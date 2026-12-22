import { randomUUID } from "node:crypto";
import { and, asc, eq, sql } from "drizzle-orm";
import { db } from "@/db";
import { dailyClosingRevisions, dailyClosingSales, dailyClosings } from "@/db/schema";
import { requireBusinessPermission, requireBusinessRole, writeAuditLog, type AuthenticatedContext } from "@/lib/auth/authorization";
import { postJournalEntryInTransaction } from "@/lib/finance/ledger";
import { addisDate, formatMinor, parseMoneyMinor } from "@/lib/sales/sale-math";
import { closingHash, dayFigures, lateChanges, reconcileCash, requiresExplanation, type DaySale } from "./cash-rules";
import { OPERATOR_ROLES, accountId, assertId, daySales, founderIds, nameOf, notify, viewerRole } from "./shared";

const EDITABLE = ["draft", "needs_correction", "reopened"] as const;
const isDate = (v: string) => {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(v)) return false;
  const d = new Date(`${v}T00:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === v;
};
export const closingRef = (n: number) => `DC-${String(n).padStart(5, "0")}`;

const signedMinor = (v: string | null): bigint | null => {
  if (v === null) return null;
  const neg = v.startsWith("-");
  const m = parseMoneyMinor(neg ? v.slice(1) : v, "amount");
  return neg ? -m : m;
};

function figuresView(sales: DaySale[]) {
  const f = dayFigures(sales);
  return {
    salesCount: f.salesCount,
    totalSales: formatMinor(f.totalMinor),
    cashSales: formatMinor(f.cashMinor),
    transferSales: formatMinor(f.transferMinor),
    mobileSales: formatMinor(f.mobileMinor),
    voidedCount: f.voidedCount,
    voidedTotal: formatMinor(f.voidedMinor),
    /** Eligible cash sales. Opening cash is not tracked, so it is not included. */
    expectedCash: formatMinor(f.cashMinor),
    returnsTracked: false,
    openingCashTracked: false,
    paymentVerification: "recorded_only",
  };
}

const saleView = (s: DaySale) => ({
  id: s.id,
  saleRef: `S-${String(s.saleNumber).padStart(5, "0")}`,
  paymentMethod: s.paymentMethod,
  amount: formatMinor(s.amountMinor),
  status: s.status,
  soldAt: s.soldAt,
});

async function loadView(tx: typeof db | Parameters<Parameters<typeof db.transaction>[0]>[0], businessId: string, closingId: string, founder: boolean, viewerId: string) {
  const [c] = await tx.select().from(dailyClosings).where(and(eq(dailyClosings.id, closingId), eq(dailyClosings.businessId, businessId)));
  if (!c) return null;
  if (!founder && c.operatorUserId !== viewerId) return null;
  if (founder && c.status === "draft") return null;
  const snapshot = c.version > 0
    ? await tx.select().from(dailyClosingSales).where(and(eq(dailyClosingSales.closingId, c.id), eq(dailyClosingSales.version, c.version))).orderBy(asc(dailyClosingSales.soldAt))
    : [];
  const revisions = await tx.select().from(dailyClosingRevisions).where(eq(dailyClosingRevisions.closingId, c.id)).orderBy(asc(dailyClosingRevisions.version));
  const now = await daySales(tx, businessId, c.operatorUserId, c.businessDate);
  const late = c.version > 0 ? lateChanges(snapshot.map((s) => ({ saleId: s.saleId, status: s.saleStatus })), now) : null;
  const events = (await tx.execute(sql`
    SELECT a.id::text AS id, a.action, a.created_at, COALESCE(p.full_name, 'Team member') AS actor_name, a.new_values
      FROM audit_logs a LEFT JOIN profiles p ON p.id = a.actor_user_id
     WHERE a.business_id = ${businessId} AND a.entity_type = 'daily_closing' AND a.entity_id = ${c.id}
     ORDER BY a.created_at, a.id`)) as unknown as Array<{ id: string; action: string; created_at: string; actor_name: string; new_values: Record<string, unknown> | null }>;
  const diff = signedMinor(c.cashDifference);
  return {
    id: c.id,
    closingRef: closingRef(c.closingNumber),
    clientClosingId: c.clientClosingId,
    operatorUserId: c.operatorUserId,
    operatorName: c.operatorName,
    businessDate: c.businessDate,
    status: c.status,
    version: c.version,
    flagged: c.flagged,
    submitted: c.version > 0
      ? {
          salesCount: c.salesCount, totalSales: c.totalSales, cashSales: c.cashSales, transferSales: c.transferSales, mobileSales: c.mobileSales,
          voidedCount: c.voidedCount, voidedTotal: c.voidedTotal, expectedCash: c.expectedCash,
        }
      : null,
    countedCash: c.countedCash,
    cashDifference: c.cashDifference,
    outcome: diff === null ? null : diff === 0n ? "balanced" : diff < 0n ? "shortage" : "overage",
    explanation: c.explanation,
    notes: c.notes,
    submittedAt: c.submittedAt,
    review: c.reviewedAt ? { byName: c.reviewedByName, at: c.reviewedAt, comment: c.reviewComment } : null,
    adjustment: c.adjustmentJournalEntryId ? { amount: c.adjustmentAmount, at: c.adjustedAt } : null,
    sales: snapshot.map((s) => ({
      id: s.saleId, saleRef: `S-${String(s.saleNumber).padStart(5, "0")}`, paymentMethod: s.paymentMethod,
      amount: s.amount, status: s.saleStatus, soldAt: s.soldAt,
    })),
    changesSinceSubmission: late
      ? { changed: late.changed, lateSales: late.late.map(saleView), voidedSince: late.voidedSince.map(saleView) }
      : null,
    revisions: revisions.map((r) => ({ version: r.version, submittedAt: r.submittedAt, snapshot: r.snapshot })),
    events: events.map((e) => ({ id: e.id, action: e.action.replace("daily_closing.", ""), createdAt: e.created_at, actorName: e.actor_name, comment: (e.new_values?.comment as string | undefined) ?? null })),
  };
}

// ---------------------------------------------------------------- operator side

/** The day as it stands now: figures, the sales behind them, and any closing already started. */
export async function dayPreview(actor: AuthenticatedContext, input: { businessId: string; date?: string }) {
  const role = await viewerRole(actor, input.businessId);
  if (role !== "sales_operator") throw new Error("Forbidden: only a sales operator prepares a closing");
  const date = input.date ?? addisDate(new Date());
  if (!isDate(date)) throw new Error("Conflict: the date is not a real date");
  if (date > addisDate(new Date())) throw new Error("Conflict: a closing cannot be for a future date");
  const sales = await daySales(db, input.businessId, actor.userId, date);
  const [existing] = await db.select().from(dailyClosings).where(and(eq(dailyClosings.businessId, input.businessId), eq(dailyClosings.operatorUserId, actor.userId), eq(dailyClosings.businessDate, date)));
  return {
    date,
    figures: figuresView(sales),
    sales: sales.map(saleView),
    closing: existing ? await loadView(db, input.businessId, existing.id, false, actor.userId) : null,
  };
}

export interface SaveClosingInput {
  businessId: string;
  clientClosingId: string;
  businessDate: string;
  countedCash: string;
  explanation?: string | null;
  notes?: string | null;
  submit: boolean;
}

export async function saveClosing(actor: AuthenticatedContext, input: SaveClosingInput) {
  assertId(input.businessId, "business");
  assertId(input.clientClosingId, "closing");
  if (!isDate(input.businessDate)) throw new Error("Conflict: the date is not a real date");
  if (input.businessDate > addisDate(new Date())) throw new Error("Conflict: a closing cannot be for a future date");
  const counted = parseMoneyMinor(input.countedCash, "the cash counted");
  const explanation = input.explanation?.trim() || null;
  const notes = input.notes?.trim() || null;
  if ((explanation?.length ?? 0) > 1000 || (notes?.length ?? 0) > 1000) throw new Error("Conflict: the explanation or notes are too long");
  const hash = closingHash(input.clientClosingId, input.businessDate, counted, explanation, notes);

  return db.transaction(async (tx) => {
    await requireBusinessRole(actor, input.businessId, OPERATOR_ROLES, tx);
    await tx.execute(sql`SELECT 1 FROM businesses WHERE id = ${input.businessId} FOR UPDATE`);
    const [existing] = await tx
      .select()
      .from(dailyClosings)
      .where(and(eq(dailyClosings.businessId, input.businessId), eq(dailyClosings.operatorUserId, actor.userId), eq(dailyClosings.businessDate, input.businessDate)))
      .for("update");
    if (existing && existing.clientClosingId !== input.clientClosingId) {
      throw new Error("Conflict: you already have a closing for this date. Open it instead of starting another.");
    }
    if (existing && !(EDITABLE as readonly string[]).includes(existing.status)) {
      const same = existing.countedCash !== null && closingHash(existing.clientClosingId, existing.businessDate, parseMoneyMinor(existing.countedCash, "cash"), existing.explanation, existing.notes) === hash;
      if (same) return { replayed: true, closing: await loadView(tx, input.businessId, existing.id, false, actor.userId) };
      throw new Error("Conflict: this closing was already submitted. Ask a founder to reopen it before changing it.");
    }

    const sales = await daySales(tx, input.businessId, actor.userId, input.businessDate);
    const f = dayFigures(sales);
    const rec = reconcileCash(f.cashMinor, counted);
    if (input.submit && requiresExplanation(rec.differenceMinor) && (explanation?.length ?? 0) < 3) {
      throw new Error(`Conflict: the cash counted is ${rec.outcome === "shortage" ? "short" : "over"} by ${formatMinor(rec.differenceMinor < 0n ? -rec.differenceMinor : rec.differenceMinor)} ETB. Explain why.`);
    }
    const operatorName = await nameOf(tx, actor.userId);
    const figures = {
      salesCount: f.salesCount, totalSales: formatMinor(f.totalMinor), cashSales: formatMinor(f.cashMinor), transferSales: formatMinor(f.transferMinor),
      mobileSales: formatMinor(f.mobileMinor), voidedCount: f.voidedCount, voidedTotal: formatMinor(f.voidedMinor),
      expectedCash: formatMinor(f.cashMinor), countedCash: formatMinor(counted), cashDifference: formatMinor(rec.differenceMinor),
      explanation, notes,
    };

    let id: string;
    let number: number;
    const wasResubmit = existing ? existing.status !== "draft" : false;
    if (existing) {
      id = existing.id;
      number = existing.closingNumber;
    } else {
      id = randomUUID();
      const [created] = await tx
        .insert(dailyClosings)
        .values({ id, businessId: input.businessId, clientClosingId: input.clientClosingId, operatorUserId: actor.userId, operatorName, businessDate: input.businessDate })
        .returning({ n: dailyClosings.closingNumber });
      number = created!.n;
    }

    if (!input.submit) {
      await tx.update(dailyClosings).set({ countedCash: figures.countedCash, explanation, notes, updatedAt: new Date() }).where(eq(dailyClosings.id, id));
      await writeAuditLog(actor, { businessId: input.businessId, action: "daily_closing.draft_saved", entityType: "daily_closing", entityId: id, newValues: { businessDate: input.businessDate } }, tx);
      return { replayed: false, closing: await loadView(tx, input.businessId, id, false, actor.userId) };
    }

    const version = (existing?.version ?? 0) + 1;
    await tx
      .update(dailyClosings)
      .set({
        status: "submitted", version, salesCount: f.salesCount, totalSales: figures.totalSales, cashSales: figures.cashSales,
        transferSales: figures.transferSales, mobileSales: figures.mobileSales, voidedCount: f.voidedCount, voidedTotal: figures.voidedTotal,
        expectedCash: figures.expectedCash, countedCash: figures.countedCash, cashDifference: figures.cashDifference, explanation, notes,
        submittedAt: new Date(), flagged: false, operatorName, updatedAt: new Date(),
      })
      .where(eq(dailyClosings.id, id));
    if (sales.length) {
      await tx.insert(dailyClosingSales).values(
        sales.map((s) => ({ businessId: input.businessId, closingId: id, version, saleId: s.id, saleNumber: s.saleNumber, paymentMethod: s.paymentMethod, amount: formatMinor(s.amountMinor), saleStatus: s.status, soldAt: new Date(s.soldAt) })),
      );
    }
    await tx.insert(dailyClosingRevisions).values({ businessId: input.businessId, closingId: id, version, snapshot: figures, submittedByUserId: actor.userId });
    await writeAuditLog(actor, { businessId: input.businessId, action: "daily_closing.submitted", entityType: "daily_closing", entityId: id, newValues: { version, outcome: rec.outcome, difference: figures.cashDifference } }, tx);
    const ref = closingRef(number);
    await notify(tx, input.businessId, await founderIds(tx, input.businessId, actor.userId), {
      title: `${wasResubmit ? "Closing sent again" : "Daily closing"} ${ref}${rec.outcome === "balanced" ? "" : rec.outcome === "shortage" ? ": cash is short" : ": cash is over"}`,
      body: `${operatorName}, ${input.businessDate}. Counted ${figures.countedCash} ETB, expected ${figures.expectedCash} ETB.`,
      linkType: "daily_closing", linkId: id, dedupeKey: `cl:submitted:${id}:${version}`,
    });
    return { replayed: false, closing: await loadView(tx, input.businessId, id, false, actor.userId) };
  });
}

// ------------------------------------------------------------------------ reads

export async function getClosing(actor: AuthenticatedContext, businessId: string, closingId: string) {
  assertId(closingId, "closing");
  const role = await viewerRole(actor, businessId);
  if (role !== "sales_operator") await requireBusinessPermission(actor, businessId, "closing.review");
  const view = await loadView(db, businessId, closingId, role !== "sales_operator", actor.userId);
  if (!view) throw new Error("Not found: closing not found");
  return { closing: view };
}

export interface ListClosingsInput {
  businessId: string; status?: string; operatorId?: string; from?: string; to?: string; outcome?: string; limit?: number; offset?: number;
}

export async function listClosings(actor: AuthenticatedContext, input: ListClosingsInput) {
  const role = await viewerRole(actor, input.businessId);
  const operator = role === "sales_operator";
  if (!operator) await requireBusinessPermission(actor, input.businessId, "closing.review");
  const limit = Math.min(Math.max(Math.trunc(input.limit ?? 50), 1), 100);
  const offset = Math.max(Math.trunc(input.offset ?? 0), 0);
  if (input.from && !isDate(input.from)) throw new Error("Conflict: the from date is not a real date");
  if (input.to && !isDate(input.to)) throw new Error("Conflict: the to date is not a real date");
  const conds = [sql`business_id = ${input.businessId}`];
  conds.push(operator ? sql`operator_user_id = ${actor.userId}` : sql`status <> 'draft'`);
  if (!operator && input.operatorId) conds.push(sql`operator_user_id = ${input.operatorId}`);
  if (input.status) conds.push(sql`status = ${input.status}`);
  if (input.from) conds.push(sql`business_date >= ${input.from}::date`);
  if (input.to) conds.push(sql`business_date <= ${input.to}::date`);
  if (input.outcome === "balanced") conds.push(sql`cash_difference = 0`);
  else if (input.outcome === "shortage") conds.push(sql`cash_difference < 0`);
  else if (input.outcome === "overage") conds.push(sql`cash_difference > 0`);
  const rows = (await db.execute(sql`
    SELECT id::text AS id, closing_number, operator_user_id::text AS operator_user_id, operator_name, business_date::text AS business_date, status, version,
           total_sales::text AS total_sales, expected_cash::text AS expected_cash, counted_cash::text AS counted_cash,
           cash_difference::text AS cash_difference, submitted_at, flagged
      FROM daily_closings WHERE ${sql.join(conds, sql` AND `)}
     ORDER BY business_date DESC, closing_number DESC LIMIT ${limit} OFFSET ${offset}`)) as unknown as Array<Record<string, string | number | boolean | null>>;
  return {
    closings: rows.map((r) => {
      const d = signedMinor(r.cash_difference as string | null);
      return {
        id: r.id, closingRef: closingRef(Number(r.closing_number)), operatorUserId: r.operator_user_id, operatorName: r.operator_name,
        businessDate: r.business_date, status: r.status, version: r.version, totalSales: r.total_sales, expectedCash: r.expected_cash,
        countedCash: r.counted_cash, cashDifference: r.cash_difference, outcome: d === null ? null : d === 0n ? "balanced" : d < 0n ? "shortage" : "overage",
        submittedAt: r.submitted_at, flagged: r.flagged,
      };
    }),
    hasMore: rows.length === limit,
  };
}

/** Founder overview for a date: who has closed, who has not. */
export async function closingOverview(actor: AuthenticatedContext, input: { businessId: string; date?: string }) {
  const role = await viewerRole(actor, input.businessId);
  if (role === "sales_operator") throw new Error("Forbidden: this overview is for founders");
  await requireBusinessPermission(actor, input.businessId, "closing.review");
  const date = input.date ?? addisDate(new Date());
  if (!isDate(date)) throw new Error("Conflict: the date is not a real date");
  const rows = (await db.execute(sql`
    SELECT m.user_id::text AS operator_id, p.full_name,
           c.id::text AS closing_id, c.status, c.cash_difference::text AS cash_difference, c.total_sales::text AS total_sales,
           COALESCE((SELECT SUM(total_amount) FROM sales s WHERE s.business_id = m.business_id AND s.operator_user_id = m.user_id
                      AND s.status = 'confirmed' AND (s.sold_at AT TIME ZONE 'Africa/Addis_Ababa')::date = ${date}::date), 0)::text AS sales_today
      FROM business_members m JOIN profiles p ON p.id = m.user_id
      LEFT JOIN daily_closings c ON c.business_id = m.business_id AND c.operator_user_id = m.user_id AND c.business_date = ${date}::date AND c.status <> 'draft'
     WHERE m.business_id = ${input.businessId} AND m.role = 'sales_operator' AND m.status = 'active'
     ORDER BY p.full_name`)) as unknown as Array<{ operator_id: string; full_name: string; closing_id: string | null; status: string | null; cash_difference: string | null; total_sales: string | null; sales_today: string }>;
  const pending = (await db.execute(sql`SELECT COUNT(*)::int AS n FROM daily_closings WHERE business_id = ${input.businessId} AND status IN ('submitted', 'under_review')`)) as unknown as Array<{ n: number }>;
  return {
    date,
    awaitingReview: pending[0]?.n ?? 0,
    operators: rows.map((r) => ({
      operatorId: r.operator_id, operatorName: r.full_name, closingId: r.closing_id, status: r.status ?? "not_started",
      totalSales: r.total_sales ?? r.sales_today, salesRecordedToday: r.sales_today, cashDifference: r.cash_difference,
    })),
  };
}

// ----------------------------------------------------------------- founder side

export interface ReviewInput {
  businessId: string;
  closingId: string;
  action: "start_review" | "accept" | "needs_correction" | "reopen";
  comment?: string | null;
}

export async function reviewClosing(actor: AuthenticatedContext, input: ReviewInput) {
  assertId(input.businessId, "business");
  assertId(input.closingId, "closing");
  const comment = input.comment?.trim() || null;
  if ((input.action === "needs_correction" || input.action === "reopen") && (comment?.length ?? 0) < 3) {
    throw new Error("Conflict: say what needs to change");
  }
  const target = { start_review: "under_review", accept: "accepted", needs_correction: "needs_correction", reopen: "reopened" }[input.action];

  return db.transaction(async (tx) => {
    await requireBusinessPermission(actor, input.businessId, "closing.review", tx);
    const [c] = await tx.select().from(dailyClosings).where(and(eq(dailyClosings.id, input.closingId), eq(dailyClosings.businessId, input.businessId))).for("update");
    if (!c || c.status === "draft") throw new Error("Not found: closing not found");
    if (c.operatorUserId === actor.userId) throw new Error("Forbidden: you cannot review your own closing");
    if (c.status === target) return { replayed: true, closing: await loadView(tx, input.businessId, c.id, true, actor.userId) };
    const allowed: Record<string, string[]> = {
      under_review: ["submitted"],
      accepted: ["submitted", "under_review"],
      needs_correction: ["submitted", "under_review"],
      reopened: ["submitted", "under_review", "accepted"],
    };
    if (!allowed[target]!.includes(c.status)) throw new Error(`Conflict: a closing that is ${c.status.replace(/_/g, " ")} cannot be ${target.replace(/_/g, " ")}`);
    if (target === "reopened" && c.adjustmentJournalEntryId) throw new Error("Conflict: this closing already has an authorized cash adjustment and cannot be reopened");
    const name = await nameOf(tx, actor.userId);
    await tx
      .update(dailyClosings)
      .set({ status: target, reviewedByUserId: actor.userId, reviewedByName: name, reviewedAt: new Date(), reviewComment: comment, flagged: target === "needs_correction" ? true : c.flagged, updatedAt: new Date() })
      .where(eq(dailyClosings.id, c.id));
    await writeAuditLog(actor, { businessId: input.businessId, action: `daily_closing.${target}`, entityType: "daily_closing", entityId: c.id, oldValues: { status: c.status }, newValues: { comment, version: c.version } }, tx);
    if (target !== "under_review") {
      const ref = closingRef(c.closingNumber);
      await notify(tx, input.businessId, [c.operatorUserId], {
        title: target === "accepted" ? `Your closing ${ref} was accepted` : target === "needs_correction" ? `Your closing ${ref} needs a correction` : `Your closing ${ref} was reopened`,
        body: comment, linkType: "daily_closing", linkId: c.id, dedupeKey: `cl:review:${c.id}:${c.version}:${target}`,
      });
    }
    return { replayed: false, closing: await loadView(tx, input.businessId, c.id, true, actor.userId) };
  });
}

/**
 * A founder authorizes writing off a counted difference. Only now is anything posted:
 * shortage Dr 5300 / Cr 1050, overage Dr 1050 / Cr 5300. Once per closing, never automatic.
 */
export async function authorizeAdjustment(actor: AuthenticatedContext, input: { businessId: string; closingId: string; comment: string }) {
  assertId(input.businessId, "business");
  assertId(input.closingId, "closing");
  const comment = input.comment.trim();
  if (comment.length < 3) throw new Error("Conflict: say why the adjustment is authorized");

  return db.transaction(async (tx) => {
    await requireBusinessPermission(actor, input.businessId, "closing.adjust", tx);
    const [c] = await tx.select().from(dailyClosings).where(and(eq(dailyClosings.id, input.closingId), eq(dailyClosings.businessId, input.businessId))).for("update");
    if (!c || c.status === "draft") throw new Error("Not found: closing not found");
    if (c.operatorUserId === actor.userId) throw new Error("Forbidden: you cannot authorize an adjustment on your own closing");
    if (c.adjustmentJournalEntryId) return { replayed: true, closing: await loadView(tx, input.businessId, c.id, true, actor.userId) };
    if (c.status !== "accepted") throw new Error("Conflict: accept the closing before authorizing an adjustment");
    const diff = signedMinor(c.cashDifference) ?? 0n;
    if (diff === 0n) throw new Error("Conflict: this closing is balanced, there is nothing to adjust");
    const amount = diff < 0n ? -diff : diff;
    const overShort = await accountId(tx, input.businessId, "5300");
    const held = await accountId(tx, input.businessId, "1050");
    const ref = closingRef(c.closingNumber);
    const posted = await postJournalEntryInTransaction(
      tx,
      actor,
      {
        businessId: input.businessId,
        entryDate: c.businessDate,
        description: `Cash ${diff < 0n ? "shortage" : "overage"} adjustment, closing ${ref}`,
        idempotencyKey: `closing-adjust:${c.id}`,
        sourceEvent: { type: "closing_adjustment", id: c.id },
        lines: diff < 0n
          ? [
              { accountId: overShort, debitAmount: formatMinor(amount), creditAmount: "0.00", description: `Shortage ${c.operatorName} ${c.businessDate}` },
              { accountId: held, debitAmount: "0.00", creditAmount: formatMinor(amount), description: "Operator cash held reduced" },
            ]
          : [
              { accountId: held, debitAmount: formatMinor(amount), creditAmount: "0.00", description: "Operator cash held increased" },
              { accountId: overShort, debitAmount: "0.00", creditAmount: formatMinor(amount), description: `Overage ${c.operatorName} ${c.businessDate}` },
            ],
      },
      { trustedSystemPosting: true },
    );
    await tx
      .update(dailyClosings)
      .set({ adjustmentAmount: formatMinor(diff), adjustmentJournalEntryId: posted.entry.id, adjustedByUserId: actor.userId, adjustedAt: new Date(), updatedAt: new Date() })
      .where(eq(dailyClosings.id, c.id));
    await writeAuditLog(actor, { businessId: input.businessId, action: "daily_closing.adjustment_authorized", entityType: "daily_closing", entityId: c.id, newValues: { amount: formatMinor(diff), comment } }, tx);
    return { replayed: false, closing: await loadView(tx, input.businessId, c.id, true, actor.userId) };
  });
}
