import { randomUUID } from "node:crypto";
import { and, eq, sql } from "drizzle-orm";
import { db } from "@/db";
import { cashHandovers, dailyClosings } from "@/db/schema";
import { requireBusinessPermission, requireBusinessRole, writeAuditLog, type AuthenticatedContext } from "@/lib/auth/authorization";
import { postJournalEntryInTransaction } from "@/lib/finance/ledger";
import { addisDate, formatMinor, parseMoneyMinor } from "@/lib/sales/sale-math";
import { confirmationOutcome, handoverHash } from "./cash-rules";
import { OPERATOR_ROLES, accountId, assertId, founderIds, nameOf, notify, operatorBalances, viewerRole } from "./shared";

const isDate = (v: string) => {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(v)) return false;
  const d = new Date(`${v}T00:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === v;
};
export const handoverRef = (n: number) => `CH-${String(n).padStart(5, "0")}`;
const signed = (v: string | null): bigint | null => {
  if (v === null) return null;
  const neg = v.startsWith("-");
  const m = parseMoneyMinor(neg ? v.slice(1) : v, "amount");
  return neg ? -m : m;
};

type Row = typeof cashHandovers.$inferSelect;

function view(h: Row, events: Array<{ id: string; action: string; createdAt: unknown; actorName: string; comment: string | null }> = []) {
  const declared = signed(h.declaredAmount) ?? 0n;
  const received = signed(h.receivedAmount);
  return {
    id: h.id,
    handoverRef: handoverRef(h.handoverNumber),
    clientHandoverId: h.clientHandoverId,
    operatorUserId: h.operatorUserId,
    operatorName: h.operatorName,
    receivingFounderId: h.receivingFounderId,
    receivingFounderName: h.receivingFounderName,
    declaredAmount: h.declaredAmount,
    receivedAmount: h.receivedAmount,
    difference: received === null ? null : formatMinor(received - declared),
    unconfirmedAmount: received !== null && received < declared ? formatMinor(declared - received) : received === null && h.status === "submitted" ? h.declaredAmount : "0.00",
    handoverAt: h.handoverAt,
    businessDate: h.businessDate,
    closingId: h.closingId,
    notes: h.notes,
    status: h.status,
    submittedAt: h.submittedAt,
    confirmedAt: h.confirmedAt,
    confirmationNote: h.confirmationNote,
    disputeReason: h.disputeReason,
    cancelReason: h.cancelReason,
    createdAt: h.createdAt,
    updatedAt: h.updatedAt,
    events,
  };
}

async function events(tx: Pick<typeof db, "execute">, businessId: string, id: string) {
  const rows = (await tx.execute(sql`
    SELECT a.id::text AS id, a.action, a.created_at, COALESCE(p.full_name, 'Team member') AS actor_name, a.new_values
      FROM audit_logs a LEFT JOIN profiles p ON p.id = a.actor_user_id
     WHERE a.business_id = ${businessId} AND a.entity_type = 'cash_handover' AND a.entity_id = ${id}
     ORDER BY a.created_at, a.id`)) as unknown as Array<{ id: string; action: string; created_at: string; actor_name: string; new_values: Record<string, unknown> | null }>;
  return rows.map((e) => ({ id: e.id, action: e.action.replace("cash_handover.", ""), createdAt: e.created_at, actorName: e.actor_name, comment: (e.new_values?.comment as string | undefined) ?? null }));
}

/** Founders an operator can hand cash to. Names only: no phone numbers. */
export async function listReceivingFounders(actor: AuthenticatedContext, businessId: string) {
  await viewerRole(actor, businessId);
  const rows = (await db.execute(sql`
    SELECT m.user_id::text AS id, p.full_name FROM business_members m JOIN profiles p ON p.id = m.user_id
     WHERE m.business_id = ${businessId} AND m.role = 'partner' AND m.status = 'active' ORDER BY p.full_name`)) as unknown as Array<{ id: string; full_name: string }>;
  return { founders: rows.map((r) => ({ id: r.id, name: r.full_name })) };
}

function balanceView(b: Awaited<ReturnType<typeof operatorBalances>>[number]) {
  return {
    operatorId: b.operatorId,
    operatorName: b.operatorName,
    cashCollected: formatMinor(b.collectedMinor),
    confirmedReceived: formatMinor(b.confirmedMinor),
    pendingConfirmation: formatMinor(b.pendingMinor),
    disputed: formatMinor(b.disputedMinor),
    adjustments: formatMinor(b.adjustmentMinor),
    outstanding: formatMinor(b.outstandingMinor),
    /** What can still be handed over: outstanding, minus what is already waiting for a founder. */
    availableToHandOver: formatMinor(b.outstandingMinor - b.pendingMinor - b.disputedMinor > 0n ? b.outstandingMinor - b.pendingMinor - b.disputedMinor : 0n),
    unresolvedShortfall: formatMinor(b.unresolvedShortMinor),
  };
}

export async function cashBalances(actor: AuthenticatedContext, businessId: string) {
  const role = await viewerRole(actor, businessId);
  if (role === "sales_operator") {
    const [mine] = await operatorBalances(db, businessId, actor.userId);
    return { scope: "mine", balances: mine ? [balanceView(mine)] : [] };
  }
  await requireBusinessPermission(actor, businessId, "handover.view");
  return { scope: "business", balances: (await operatorBalances(db, businessId)).map(balanceView) };
}

export async function cashSummary(actor: AuthenticatedContext, businessId: string) {
  const role = await viewerRole(actor, businessId);
  const operator = role === "sales_operator";
  if (!operator) await requireBusinessPermission(actor, businessId, "handover.view");
  const today = addisDate(new Date());
  const who = operator ? sql`AND operator_user_id = ${actor.userId}` : sql``;
  const [t] = (await db.execute(sql`
    SELECT
      (SELECT COALESCE(SUM(total_amount), 0) FROM sales WHERE business_id = ${businessId} AND status = 'confirmed' AND payment_method = 'cash'
         AND (sold_at AT TIME ZONE 'Africa/Addis_Ababa')::date = ${today}::date ${who})::text AS collected_today,
      (SELECT COALESCE(SUM(declared_amount), 0) FROM cash_handovers WHERE business_id = ${businessId} AND status NOT IN ('draft', 'cancelled')
         AND (submitted_at AT TIME ZONE 'Africa/Addis_Ababa')::date = ${today}::date ${who})::text AS declared_today,
      (SELECT COALESCE(SUM(received_amount), 0) FROM cash_handovers WHERE business_id = ${businessId} AND status IN ('confirmed', 'partially_confirmed')
         AND (confirmed_at AT TIME ZONE 'Africa/Addis_Ababa')::date = ${today}::date ${who})::text AS confirmed_today,
      (SELECT COUNT(*) FROM cash_handovers WHERE business_id = ${businessId} AND status = 'submitted' ${who})::int AS pending_count,
      (SELECT COUNT(*) FROM cash_handovers WHERE business_id = ${businessId} AND (status IN ('disputed', 'partially_confirmed')) ${who})::int AS discrepancy_count`)) as unknown as Array<Record<string, string | number>>;
  const balances = (await operatorBalances(db, businessId, operator ? actor.userId : undefined)).map(balanceView);
  const sum = (k: "outstanding" | "pendingConfirmation") => balances.reduce((s, b) => s + (signed(b[k]) ?? 0n), 0n);
  const recent = await listHandovers(actor, { businessId, limit: 5 });
  return {
    scope: operator ? "mine" : "business",
    date: today,
    collectedToday: t?.collected_today,
    declaredToday: t?.declared_today,
    confirmedToday: t?.confirmed_today,
    awaitingConfirmation: formatMinor(sum("pendingConfirmation")),
    outstanding: formatMinor(sum("outstanding")),
    pendingCount: Number(t?.pending_count ?? 0),
    discrepancyCount: Number(t?.discrepancy_count ?? 0),
    balances,
    recent: recent.handovers,
  };
}

// ----------------------------------------------------------------------- operator

export interface SaveHandoverInput {
  businessId: string;
  clientHandoverId: string;
  receivingFounderId: string;
  amount: string;
  handoverAt: string;
  businessDate?: string | null;
  closingId?: string | null;
  notes?: string | null;
  submit: boolean;
}

export async function saveHandover(actor: AuthenticatedContext, input: SaveHandoverInput) {
  assertId(input.businessId, "business");
  assertId(input.clientHandoverId, "handover");
  assertId(input.receivingFounderId, "founder");
  const amount = parseMoneyMinor(input.amount, "the amount");
  if (amount === 0n) throw new Error("Conflict: the amount must be above zero");
  const at = new Date(input.handoverAt);
  if (Number.isNaN(at.getTime())) throw new Error("Conflict: the handover time is not valid");
  if (at.getTime() > Date.now() + 5 * 60_000) throw new Error("Conflict: the handover time cannot be in the future");
  if (input.businessDate && !isDate(input.businessDate)) throw new Error("Conflict: the business date is not a real date");
  const notes = input.notes?.trim() || null;
  if ((notes?.length ?? 0) > 500) throw new Error("Conflict: the notes are too long");
  if (input.closingId) assertId(input.closingId, "closing");
  const hash = handoverHash(input.clientHandoverId, input.receivingFounderId, amount, at.toISOString(), input.businessDate ?? null, input.closingId ?? null, notes);

  return db.transaction(async (tx) => {
    await requireBusinessRole(actor, input.businessId, OPERATOR_ROLES, tx);
    await tx.execute(sql`SELECT 1 FROM businesses WHERE id = ${input.businessId} FOR UPDATE`);
    const [existing] = await tx
      .select()
      .from(cashHandovers)
      .where(and(eq(cashHandovers.businessId, input.businessId), eq(cashHandovers.clientHandoverId, input.clientHandoverId)))
      .for("update");
    if (existing && existing.operatorUserId !== actor.userId) throw new Error("Not found: handover not found");
    if (existing && existing.status !== "draft") {
      if (existing.contentHash !== hash) throw new Error("Conflict: this handover was already sent with different details");
      return { replayed: true, handover: await get(tx, input.businessId, existing.id) };
    }

    const [founder] = (await tx.execute(sql`
      SELECT p.full_name FROM business_members m JOIN profiles p ON p.id = m.user_id
       WHERE m.business_id = ${input.businessId} AND m.user_id = ${input.receivingFounderId} AND m.role = 'partner' AND m.status = 'active'`)) as unknown as Array<{ full_name: string }>;
    if (!founder) throw new Error("Conflict: choose one of the founders to receive the cash");
    if (input.closingId) {
      const [c] = await tx.select({ id: dailyClosings.id }).from(dailyClosings).where(and(eq(dailyClosings.id, input.closingId), eq(dailyClosings.businessId, input.businessId), eq(dailyClosings.operatorUserId, actor.userId)));
      if (!c) throw new Error("Conflict: that closing is not yours");
    }
    if (input.submit) {
      const [b] = await operatorBalances(tx, input.businessId, actor.userId);
      const waiting = existing ? 0n : 0n; // a draft is not counted in pending
      const available = (b?.outstandingMinor ?? 0n) - (b?.pendingMinor ?? 0n) - (b?.disputedMinor ?? 0n) - waiting;
      if (amount > available) {
        throw new Error(`Conflict: you can hand over at most ${formatMinor(available > 0n ? available : 0n)} ETB right now. The rest is already waiting for a founder or is not yours to hand over.`);
      }
    }
    const operatorName = await nameOf(tx, actor.userId);
    let id: string;
    let number: number;
    const values = {
      contentHash: hash, receivingFounderId: input.receivingFounderId, receivingFounderName: founder.full_name, declaredAmount: formatMinor(amount),
      handoverAt: at, businessDate: input.businessDate ?? null, closingId: input.closingId ?? null, notes, operatorName,
    };
    if (existing) {
      id = existing.id;
      number = existing.handoverNumber;
      await tx.update(cashHandovers).set({ ...values, updatedAt: new Date() }).where(eq(cashHandovers.id, id));
    } else {
      id = randomUUID();
      const [created] = await tx
        .insert(cashHandovers)
        .values({ id, businessId: input.businessId, clientHandoverId: input.clientHandoverId, operatorUserId: actor.userId, ...values })
        .returning({ n: cashHandovers.handoverNumber });
      number = created!.n;
    }
    if (!input.submit) {
      await writeAuditLog(actor, { businessId: input.businessId, action: "cash_handover.draft_saved", entityType: "cash_handover", entityId: id, newValues: { amount: formatMinor(amount) } }, tx);
      return { replayed: false, handover: await get(tx, input.businessId, id) };
    }
    await tx.update(cashHandovers).set({ status: "submitted", submittedAt: new Date(), updatedAt: new Date() }).where(and(eq(cashHandovers.id, id), eq(cashHandovers.status, "draft")));
    await writeAuditLog(actor, { businessId: input.businessId, action: "cash_handover.submitted", entityType: "cash_handover", entityId: id, newValues: { amount: formatMinor(amount), founder: founder.full_name } }, tx);
    await notify(tx, input.businessId, [input.receivingFounderId], {
      title: `Cash handover ${handoverRef(number)} needs your confirmation`,
      body: `${operatorName} says they handed you ${formatMinor(amount)} ETB.`,
      linkType: "cash_handover", linkId: id, dedupeKey: `ch:submitted:${id}`,
    });
    return { replayed: false, handover: await get(tx, input.businessId, id) };
  });
}

export async function cancelHandover(actor: AuthenticatedContext, input: { businessId: string; handoverId: string; reason: string }) {
  assertId(input.businessId, "business");
  assertId(input.handoverId, "handover");
  const reason = input.reason.trim();
  if (reason.length < 3) throw new Error("Conflict: say why it is cancelled");
  return db.transaction(async (tx) => {
    await requireBusinessRole(actor, input.businessId, OPERATOR_ROLES, tx);
    const [h] = await tx.select().from(cashHandovers).where(and(eq(cashHandovers.id, input.handoverId), eq(cashHandovers.businessId, input.businessId))).for("update");
    if (!h || h.operatorUserId !== actor.userId) throw new Error("Not found: handover not found");
    if (h.status === "cancelled") return { replayed: true, handover: await get(tx, input.businessId, h.id) };
    if (h.status !== "draft" && h.status !== "submitted") throw new Error(`Conflict: a ${h.status.replace(/_/g, " ")} handover can no longer be cancelled`);
    await tx.update(cashHandovers).set({ status: "cancelled", cancelledAt: new Date(), cancelReason: reason, updatedAt: new Date() }).where(eq(cashHandovers.id, h.id));
    await writeAuditLog(actor, { businessId: input.businessId, action: "cash_handover.cancelled", entityType: "cash_handover", entityId: h.id, oldValues: { status: h.status }, newValues: { comment: reason } }, tx);
    if (h.status === "submitted") {
      await notify(tx, input.businessId, [h.receivingFounderId], { title: `Cash handover ${handoverRef(h.handoverNumber)} was cancelled`, body: reason, linkType: "cash_handover", linkId: h.id, dedupeKey: `ch:cancelled:${h.id}` });
    }
    return { replayed: false, handover: await get(tx, input.businessId, h.id) };
  });
}

// ---------------------------------------------------------------------- founder

export interface ConfirmInput {
  businessId: string;
  handoverId: string;
  action: "confirm" | "dispute";
  receivedAmount?: string;
  note?: string | null;
}

/**
 * Only the founder who received the cash confirms it, with the amount really received.
 * Only now does money move in the books: Dr 1000 Cash on hand / Cr 1050 Operator cash held, for the received amount.
 */
export async function confirmHandover(actor: AuthenticatedContext, input: ConfirmInput) {
  assertId(input.businessId, "business");
  assertId(input.handoverId, "handover");
  const note = input.note?.trim() || null;

  return db.transaction(async (tx) => {
    await requireBusinessPermission(actor, input.businessId, "handover.confirm", tx);
    const [h] = await tx.select().from(cashHandovers).where(and(eq(cashHandovers.id, input.handoverId), eq(cashHandovers.businessId, input.businessId))).for("update");
    if (!h || h.status === "draft") throw new Error("Not found: handover not found");
    if (h.operatorUserId === actor.userId) throw new Error("Forbidden: you cannot confirm your own handover");
    if (h.receivingFounderId !== actor.userId) throw new Error(`Forbidden: only ${h.receivingFounderName}, who was named to receive this cash, can confirm it`);
    const ref = handoverRef(h.handoverNumber);

    if (input.action === "dispute") {
      if ((note?.length ?? 0) < 3) throw new Error("Conflict: say what is wrong");
      if (h.status === "disputed") return { replayed: true, handover: await get(tx, input.businessId, h.id) };
      if (h.status !== "submitted") throw new Error(`Conflict: a ${h.status.replace(/_/g, " ")} handover cannot be disputed`);
      await tx.update(cashHandovers).set({ status: "disputed", disputedAt: new Date(), disputeReason: note, updatedAt: new Date() }).where(eq(cashHandovers.id, h.id));
      await writeAuditLog(actor, { businessId: input.businessId, action: "cash_handover.disputed", entityType: "cash_handover", entityId: h.id, newValues: { comment: note } }, tx);
      await notify(tx, input.businessId, [h.operatorUserId], { title: `A problem was reported with cash handover ${ref}`, body: note, linkType: "cash_handover", linkId: h.id, dedupeKey: `ch:disputed:${h.id}` });
      return { replayed: false, handover: await get(tx, input.businessId, h.id) };
    }

    if (input.receivedAmount === undefined) throw new Error("Conflict: enter the amount you actually received");
    const received = parseMoneyMinor(input.receivedAmount, "the received amount");
    const declared = signed(h.declaredAmount) ?? 0n;
    const outcome = confirmationOutcome(declared, received);

    if (h.status === "confirmed" || h.status === "partially_confirmed") {
      if (signed(h.receivedAmount) === received) return { replayed: true, handover: await get(tx, input.businessId, h.id) };
      throw new Error("Conflict: this handover was already confirmed with a different amount");
    }
    if (h.status !== "submitted" && h.status !== "disputed") throw new Error(`Conflict: a ${h.status.replace(/_/g, " ")} handover cannot be confirmed`);
    if (outcome.differenceMinor !== 0n && (note?.length ?? 0) < 3) {
      throw new Error(`Conflict: the amount received is ${outcome.differenceMinor < 0n ? "less" : "more"} than declared. Add a note explaining the difference.`);
    }

    let journalId: string | null = null;
    if (received > 0n) {
      const cash = await accountId(tx, input.businessId, "1000");
      const held = await accountId(tx, input.businessId, "1050");
      const posted = await postJournalEntryInTransaction(
        tx,
        actor,
        {
          businessId: input.businessId,
          entryDate: addisDate(new Date()),
          description: `Cash handover ${ref} received from ${h.operatorName}`,
          idempotencyKey: `handover-confirm:${h.id}`,
          sourceEvent: { type: "cash_handover", id: h.id },
          lines: [
            { accountId: cash, debitAmount: formatMinor(received), creditAmount: "0.00", description: "Cash received by a founder" },
            { accountId: held, debitAmount: "0.00", creditAmount: formatMinor(received), description: `Cash held by ${h.operatorName}` },
          ],
        },
        { trustedSystemPosting: true },
      );
      journalId = posted.entry.id;
    }
    await tx
      .update(cashHandovers)
      .set({ status: outcome.status, receivedAmount: formatMinor(received), confirmedByUserId: actor.userId, confirmedAt: new Date(), confirmationNote: note, journalEntryId: journalId, updatedAt: new Date() })
      .where(eq(cashHandovers.id, h.id));
    await writeAuditLog(actor, { businessId: input.businessId, action: "cash_handover.confirmed", entityType: "cash_handover", entityId: h.id, oldValues: { status: h.status }, newValues: { received: formatMinor(received), declared: h.declaredAmount, status: outcome.status, comment: note } }, tx);
    await notify(tx, input.businessId, [h.operatorUserId], {
      title: outcome.status === "confirmed" ? `Cash handover ${ref} was confirmed` : `Cash handover ${ref} was partly confirmed`,
      body: outcome.status === "confirmed" ? `${formatMinor(received)} ETB received.` : `${formatMinor(received)} ETB received of ${h.declaredAmount} ETB declared.${note ? ` ${note}` : ""}`,
      linkType: "cash_handover", linkId: h.id, dedupeKey: `ch:confirmed:${h.id}`,
    });
    return { replayed: false, handover: await get(tx, input.businessId, h.id) };
  });
}

// ------------------------------------------------------------------------ reads

async function get(tx: Pick<typeof db, "select" | "execute">, businessId: string, id: string) {
  const [h] = await tx.select().from(cashHandovers).where(and(eq(cashHandovers.id, id), eq(cashHandovers.businessId, businessId)));
  return h ? view(h, await events(tx, businessId, id)) : null;
}

export async function getHandover(actor: AuthenticatedContext, businessId: string, handoverId: string) {
  assertId(handoverId, "handover");
  const role = await viewerRole(actor, businessId);
  if (role !== "sales_operator") await requireBusinessPermission(actor, businessId, "handover.view");
  const h = await get(db, businessId, handoverId);
  if (!h || (role === "sales_operator" && h.operatorUserId !== actor.userId) || (role !== "sales_operator" && h.status === "draft")) {
    throw new Error("Not found: handover not found");
  }
  return { handover: h };
}

export const HANDOVER_STATUSES = ["draft", "submitted", "confirmed", "partially_confirmed", "disputed", "cancelled"] as const;

export async function listHandovers(
  actor: AuthenticatedContext,
  input: { businessId: string; status?: string; operatorId?: string; q?: string; from?: string; to?: string; limit?: number; offset?: number },
) {
  const role = await viewerRole(actor, input.businessId);
  const operator = role === "sales_operator";
  if (!operator) await requireBusinessPermission(actor, input.businessId, "handover.view");
  const limit = Math.min(Math.max(Math.trunc(input.limit ?? 50), 1), 100);
  const offset = Math.max(Math.trunc(input.offset ?? 0), 0);
  if (input.status && !(HANDOVER_STATUSES as readonly string[]).includes(input.status)) throw new Error("Conflict: unknown status filter");
  if (input.from && !isDate(input.from)) throw new Error("Conflict: the from date is not a real date");
  if (input.to && !isDate(input.to)) throw new Error("Conflict: the to date is not a real date");
  const conds = [sql`business_id = ${input.businessId}`, operator ? sql`operator_user_id = ${actor.userId}` : sql`status <> 'draft'`];
  if (!operator && input.operatorId) conds.push(sql`operator_user_id = ${input.operatorId}`);
  if (input.status) conds.push(sql`status = ${input.status}`);
  if (input.from) conds.push(sql`(handover_at AT TIME ZONE 'Africa/Addis_Ababa')::date >= ${input.from}::date`);
  if (input.to) conds.push(sql`(handover_at AT TIME ZONE 'Africa/Addis_Ababa')::date <= ${input.to}::date`);
  const q = input.q?.trim();
  if (q) {
    const like = `%${q.replace(/[\\%_]/g, (c) => `\\${c}`)}%`;
    conds.push(sql`('CH-' || lpad(handover_number::text, 5, '0') ILIKE ${like} OR operator_name ILIKE ${like})`);
  }
  const rows = await db
    .select()
    .from(cashHandovers)
    .where(sql.join(conds, sql` AND `))
    .orderBy(sql`${cashHandovers.handoverAt} DESC`, sql`${cashHandovers.handoverNumber} DESC`)
    .limit(limit)
    .offset(offset);
  return { handovers: rows.map((r) => view(r)), hasMore: rows.length === limit };
}

/** Daily, weekly or monthly cash report. Pending and disputed amounts are shown apart from confirmed cash. */
export async function handoverReport(
  actor: AuthenticatedContext,
  input: { businessId: string; from: string; to: string; operatorId?: string },
) {
  const role = await viewerRole(actor, input.businessId);
  const operator = role === "sales_operator";
  if (!operator) await requireBusinessPermission(actor, input.businessId, "handover.view");
  if (!isDate(input.from) || !isDate(input.to) || input.from > input.to) throw new Error("Conflict: choose a valid date range");
  const opId = operator ? actor.userId : input.operatorId;
  if (opId) assertId(opId, "operator");
  const who = opId ? sql`AND operator_user_id = ${opId}` : sql``;
  const [t] = (await db.execute(sql`
    SELECT
      (SELECT COALESCE(SUM(total_amount), 0) FROM sales WHERE business_id = ${input.businessId} AND status = 'confirmed' AND payment_method = 'cash'
         AND (sold_at AT TIME ZONE 'Africa/Addis_Ababa')::date BETWEEN ${input.from}::date AND ${input.to}::date ${who})::text AS collected,
      COALESCE(SUM(declared_amount) FILTER (WHERE status NOT IN ('draft', 'cancelled')), 0)::text AS declared,
      COALESCE(SUM(received_amount) FILTER (WHERE status IN ('confirmed', 'partially_confirmed')), 0)::text AS confirmed,
      COALESCE(SUM(declared_amount) FILTER (WHERE status = 'submitted'), 0)::text AS pending,
      COALESCE(SUM(declared_amount) FILTER (WHERE status = 'disputed'), 0)::text AS disputed,
      COALESCE(SUM(declared_amount - received_amount) FILTER (WHERE status = 'partially_confirmed'), 0)::text AS shortages,
      COALESCE(SUM(received_amount - declared_amount) FILTER (WHERE status = 'confirmed' AND received_amount > declared_amount), 0)::text AS overages
      FROM cash_handovers
     WHERE business_id = ${input.businessId} AND (handover_at AT TIME ZONE 'Africa/Addis_Ababa')::date BETWEEN ${input.from}::date AND ${input.to}::date ${who}`)) as unknown as Array<Record<string, string>>;
  const byOperator = (await db.execute(sql`
    SELECT operator_name AS name, COALESCE(SUM(declared_amount) FILTER (WHERE status NOT IN ('draft', 'cancelled')), 0)::text AS declared,
           COALESCE(SUM(received_amount) FILTER (WHERE status IN ('confirmed', 'partially_confirmed')), 0)::text AS confirmed
      FROM cash_handovers WHERE business_id = ${input.businessId} AND (handover_at AT TIME ZONE 'Africa/Addis_Ababa')::date BETWEEN ${input.from}::date AND ${input.to}::date ${who}
     GROUP BY operator_name ORDER BY operator_name`)) as unknown as Array<{ name: string; declared: string; confirmed: string }>;
  const byFounder = operator ? [] : ((await db.execute(sql`
    SELECT receiving_founder_name AS name, COALESCE(SUM(declared_amount) FILTER (WHERE status NOT IN ('draft', 'cancelled')), 0)::text AS declared,
           COALESCE(SUM(received_amount) FILTER (WHERE status IN ('confirmed', 'partially_confirmed')), 0)::text AS confirmed
      FROM cash_handovers WHERE business_id = ${input.businessId} AND (handover_at AT TIME ZONE 'Africa/Addis_Ababa')::date BETWEEN ${input.from}::date AND ${input.to}::date ${who}
     GROUP BY receiving_founder_name ORDER BY receiving_founder_name`)) as unknown as Array<{ name: string; declared: string; confirmed: string }>);
  const outstanding = (await operatorBalances(db, input.businessId, opId)).reduce((s, b) => s + b.outstandingMinor, 0n);
  return {
    from: input.from,
    to: input.to,
    cashCollected: t?.collected,
    declared: t?.declared,
    confirmedReceived: t?.confirmed,
    pendingConfirmation: t?.pending,
    disputed: t?.disputed,
    shortages: t?.shortages,
    overages: t?.overages,
    outstandingNow: formatMinor(outstanding),
    byOperator,
    byFounder,
  };
}
