import { randomUUID } from "node:crypto";
import { and, asc, eq, inArray, sql } from "drizzle-orm";
import { db } from "@/db";
import {
  businesses,
  inventoryItems,
  inventoryStockMovements,
  notifications,
  profiles,
  stockRequestDecisions,
  stockRequestFulfillmentItems,
  stockRequestFulfillments,
  stockRequestItems,
  stockRequests,
} from "@/db/schema";
import {
  requireActiveMember,
  requireBusinessPermission,
  requireBusinessRole,
  writeAuditLog,
  type AuthenticatedContext,
} from "@/lib/auth/authorization";
import { computeItemStockSummary } from "@/lib/procurement/inventory-management";
import { addisDate, averageCostMinor } from "@/lib/sales/sale-math";
import { costBasis } from "@/lib/sales/sales";
import {
  ACTION_LABELS,
  fulfillmentHash,
  parseFulfillLines,
  formatMilli,
  isRealDate,
  normalizeRequest,
  parseMilli,
  planFulfillment,
  requestHash,
  requestRef,
  resolveDecision,
  stageOf,
  type DecisionLineInput,
  type FulfillLineInput,
  type RequestInput,
  type RequestStatus,
} from "./request-rules";

type Transaction = Parameters<Parameters<typeof db.transaction>[0]>[0];
type Executor = Transaction | typeof db;

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
/** Operators are let in on purpose, only by the role checks in this file. */
const OPERATOR_ACCESS = { allowSalesOperator: true } as const;
const OPERATOR_ROLES = ["sales_operator"] as const;

const assertId = (value: string, what: string) => {
  if (!UUID.test(value)) throw new Error(`Conflict: the ${what} id is not valid`);
};
const milli = (v: string | null | undefined) => parseMilli(v ?? "0", "a quantity", true);

// --------------------------------------------------------------------- access

type Viewer = { kind: "operator" } | { kind: "founder" };

async function viewerOf(actor: AuthenticatedContext, businessId: string, tx: Executor = db): Promise<Viewer> {
  assertId(businessId, "business");
  const member = await requireActiveMember(actor, businessId, tx, OPERATOR_ACCESS);
  if (member.role === "sales_operator") return { kind: "operator" };
  await requireBusinessPermission(actor, businessId, "stock_requests.view", tx);
  return { kind: "founder" };
}

async function nameOf(tx: Executor, userId: string): Promise<string> {
  const [row] = await tx.select({ name: profiles.fullName }).from(profiles).where(eq(profiles.id, userId));
  return row?.name ?? "Team member";
}

async function lockBusiness(tx: Transaction, businessId: string) {
  const [business] = await tx.select({ id: businesses.id }).from(businesses).where(eq(businesses.id, businessId)).for("update");
  if (!business) throw new Error("Not found: business not found");
}

// ------------------------------------------------------------- notifications

/**
 * One notification per person per event. `dedupeKey` makes a retried request harmless:
 * the unique index silently skips a second copy.
 */
async function notify(
  tx: Transaction,
  businessId: string,
  recipients: readonly string[],
  note: { title: string; body: string | null; requestId: string; dedupeKey: string },
) {
  const unique = [...new Set(recipients)];
  if (unique.length === 0) return;
  await tx
    .insert(notifications)
    .values(
      unique.map((userId) => ({
        businessId,
        recipientUserId: userId,
        kind: "system",
        title: note.title,
        body: note.body,
        linkType: "stock_request",
        linkId: note.requestId,
        dedupeKey: `${note.dedupeKey}:${userId}`,
      })),
    )
    .onConflictDoNothing();
}

async function founderIds(tx: Transaction, businessId: string, except: string): Promise<string[]> {
  const rows = (await tx.execute(sql`
    SELECT user_id::text AS user_id FROM business_members
     WHERE business_id = ${businessId} AND status = 'active' AND role = 'partner' AND user_id <> ${except}`)) as unknown as Array<{ user_id: string }>;
  return rows.map((r) => r.user_id);
}

// ------------------------------------------------------------------- the view

interface ItemRow {
  id: string;
  inventory_item_id: string;
  item_name: string;
  category: string;
  unit: string;
  requested: string;
  approved: string | null;
  issued: string;
}

async function loadItems(tx: Executor, requestId: string): Promise<ItemRow[]> {
  return (await tx.execute(sql`
    SELECT i.id::text AS id, i.inventory_item_id::text AS inventory_item_id, i.item_name, i.category, i.unit,
           i.requested_quantity::text AS requested, i.approved_quantity::text AS approved,
           COALESCE((SELECT SUM(fi.quantity) FROM stock_request_fulfillment_items fi WHERE fi.request_item_id = i.id), 0)::text AS issued
      FROM stock_request_items i
     WHERE i.request_id = ${requestId}
     ORDER BY lower(i.item_name), i.id`)) as unknown as ItemRow[];
}

function itemView(r: ItemRow) {
  const requested = milli(r.requested);
  const approved = r.approved === null ? null : milli(r.approved);
  const issued = milli(r.issued);
  return {
    id: r.id,
    inventoryItemId: r.inventory_item_id,
    name: r.item_name,
    category: r.category,
    unit: r.unit,
    requested: formatMilli(requested),
    approved: approved === null ? null : formatMilli(approved),
    issued: formatMilli(issued),
    /** Approved but not yet issued. */
    outstanding: approved === null ? null : formatMilli(approved > issued ? approved - issued : 0n),
    /** Requested but not approved. */
    notApproved: approved === null ? null : formatMilli(requested - approved),
  };
}

async function loadView(tx: Executor, businessId: string, requestId: string, viewer: Viewer, viewerId: string) {
  const [r] = await tx
    .select()
    .from(stockRequests)
    .where(and(eq(stockRequests.id, requestId), eq(stockRequests.businessId, businessId)));
  if (!r) return null;
  if (viewer.kind === "operator" && r.requesterUserId !== viewerId) return null;
  if (viewer.kind === "founder" && r.status === "draft") return null;

  const items = (await loadItems(tx, requestId)).map(itemView);
  const fulfillments = await tx
    .select()
    .from(stockRequestFulfillments)
    .where(eq(stockRequestFulfillments.requestId, requestId))
    .orderBy(asc(stockRequestFulfillments.fulfillmentNumber));
  const lines = fulfillments.length
    ? ((await tx.execute(sql`
        SELECT fi.id::text AS id, fi.fulfillment_id::text AS fulfillment_id, fi.request_item_id::text AS request_item_id,
               fi.quantity::text AS quantity, fi.unit, fi.movement_id::text AS movement_id,
               si.item_name, m.balance_before::text AS balance_before, m.balance_after::text AS balance_after
          FROM stock_request_fulfillment_items fi
          JOIN stock_request_items si ON si.id = fi.request_item_id
          JOIN inventory_stock_movements m ON m.id = fi.movement_id
         WHERE fi.fulfillment_id IN (${sql.join(fulfillments.map((f) => sql`${f.id}`), sql`, `)})
         ORDER BY lower(si.item_name)`)) as unknown as Array<{
        id: string; fulfillment_id: string; request_item_id: string; quantity: string; unit: string;
        movement_id: string; item_name: string; balance_before: string | null; balance_after: string | null;
      }>)
    : [];
  const [decision] = await tx.select().from(stockRequestDecisions).where(eq(stockRequestDecisions.requestId, requestId));
  const events = (await tx.execute(sql`
    SELECT a.id::text AS id, a.action, a.created_at, COALESCE(p.full_name, 'Team member') AS actor_name,
           a.actor_user_id::text AS actor_user_id, a.new_values
      FROM audit_logs a LEFT JOIN profiles p ON p.id = a.actor_user_id
     WHERE a.business_id = ${businessId} AND a.entity_type = 'stock_request' AND a.entity_id = ${requestId}
     ORDER BY a.created_at, a.id`)) as unknown as Array<{
    id: string; action: string; created_at: string; actor_name: string; actor_user_id: string | null; new_values: unknown;
  }>;

  const issuedAnything = items.some((i) => milli(i.issued) > 0n);
  const status = r.status as RequestStatus;
  return {
    id: r.id,
    requestRef: requestRef(r.requestNumber),
    clientRequestId: r.clientRequestId,
    requesterUserId: r.requesterUserId,
    requesterName: r.requesterName,
    requestDate: r.requestDate,
    priority: r.priority,
    reason: r.reason,
    notes: r.notes,
    status,
    stage: stageOf(status, issuedAnything),
    submittedAt: r.submittedAt,
    createdAt: r.createdAt,
    updatedAt: r.updatedAt,
    decision: decision
      ? {
          decision: decision.decision,
          decidedByName: decision.decidedByName,
          decidedAt: decision.decidedAt,
          comment: decision.comment,
        }
      : null,
    cancellation: r.cancelledAt ? { cancelledAt: r.cancelledAt, reason: r.cancelReason, byRequester: r.cancelledByUserId === r.requesterUserId } : null,
    items,
    fulfillments: fulfillments.map((f) => ({
      id: f.id,
      number: f.fulfillmentNumber,
      fulfilledOn: f.fulfilledOn,
      issuedByName: f.issuedByName,
      receivedByName: f.receivedByName,
      notes: f.notes,
      createdAt: f.createdAt,
      confirmedAt: f.confirmedAt,
      confirmationNote: f.confirmationNote,
      lines: lines
        .filter((l) => l.fulfillment_id === f.id)
        .map((l) => ({
          id: l.id,
          requestItemId: l.request_item_id,
          name: l.item_name,
          quantity: formatMilli(milli(l.quantity)),
          unit: l.unit,
          movementId: l.movement_id,
          ...(viewer.kind === "founder" ? { balanceBefore: l.balance_before, balanceAfter: l.balance_after } : {}),
        })),
    })),
    awaitingConfirmation: fulfillments.filter((f) => !f.confirmedAt).length,
    events: events.map((e) => ({
      id: e.id,
      action: e.action,
      label: ACTION_LABELS[e.action] ?? e.action,
      createdAt: e.created_at,
      actorName: e.actor_name,
    })),
  };
}

// --------------------------------------------------------------- item picker

/** Items an operator can ask for. No stock levels and no costs: only what is needed to pick an item. */
export async function listRequestableItems(actor: AuthenticatedContext, businessId: string) {
  await viewerOf(actor, businessId);
  const rows = (await db.execute(sql`
    SELECT i.id::text AS id, i.item_code, i.name, i.category, i.base_unit,
           EXISTS (SELECT 1 FROM sellable_products sp WHERE sp.inventory_item_id = i.id) AS is_finished
      FROM inventory_items i
     WHERE i.business_id = ${businessId} AND i.is_active AND i.is_stock_tracked
     ORDER BY lower(i.name)`)) as unknown as Array<{
    id: string; item_code: string; name: string; category: string; base_unit: string; is_finished: boolean;
  }>;
  return {
    items: rows.map((r) => ({
      id: r.id,
      itemCode: r.item_code,
      name: r.name,
      category: r.category,
      unit: r.base_unit,
      isFinishedProduct: r.is_finished,
    })),
  };
}

// --------------------------------------------------------------------- create

export interface SaveRequestInput extends RequestInput {
  businessId: string;
  submit: boolean;
}

export async function saveRequest(actor: AuthenticatedContext, input: SaveRequestInput) {
  assertId(input.businessId, "business");
  const n = normalizeRequest(input);
  if (n.requestDate > addisDate(new Date())) throw new Error("Conflict: the request date cannot be in the future");
  const hash = requestHash(input.clientRequestId, n);

  return db.transaction(async (tx) => {
    await requireBusinessRole(actor, input.businessId, OPERATOR_ROLES, tx);
    await lockBusiness(tx, input.businessId);

    const [existing] = await tx
      .select()
      .from(stockRequests)
      .where(and(eq(stockRequests.businessId, input.businessId), eq(stockRequests.clientRequestId, input.clientRequestId)))
      .for("update");
    if (existing && existing.requesterUserId !== actor.userId) throw new Error("Not found: request not found");
    if (existing && existing.status !== "draft") {
      if (existing.contentHash !== hash) throw new Error("Conflict: this request was already sent with different details");
      return { replayed: true, request: await loadView(tx, input.businessId, existing.id, { kind: "operator" }, actor.userId) };
    }

    const ids = n.items.map((i) => i.inventoryItemId);
    const items = await tx
      .select()
      .from(inventoryItems)
      .where(and(eq(inventoryItems.businessId, input.businessId), inArray(inventoryItems.id, ids)));
    const byId = new Map(items.map((i) => [i.id, i]));
    for (const line of n.items) {
      const item = byId.get(line.inventoryItemId);
      if (!item) throw new Error("Conflict: an item does not exist");
      if (!item.isActive || !item.isStockTracked) throw new Error(`Conflict: ${item.name} cannot be requested`);
      if (item.baseUnit.trim().toLowerCase() !== line.unit.toLowerCase()) {
        throw new Error(`Conflict: ${item.name} is counted in ${item.baseUnit}, not ${line.unit}`);
      }
    }

    const requesterName = await nameOf(tx, actor.userId);
    let requestId: string;
    let number: number;
    if (existing) {
      requestId = existing.id;
      number = existing.requestNumber;
      await tx.delete(stockRequestItems).where(eq(stockRequestItems.requestId, requestId));
      await tx
        .update(stockRequests)
        .set({ contentHash: hash, requestDate: n.requestDate, priority: n.priority, reason: n.reason, notes: n.notes, requesterName, updatedAt: new Date() })
        .where(eq(stockRequests.id, requestId));
    } else {
      requestId = randomUUID();
      const [created] = await tx
        .insert(stockRequests)
        .values({
          id: requestId,
          businessId: input.businessId,
          clientRequestId: input.clientRequestId,
          contentHash: hash,
          requesterUserId: actor.userId,
          requesterName,
          requestDate: n.requestDate,
          priority: n.priority,
          reason: n.reason,
          notes: n.notes,
        })
        .returning({ number: stockRequests.requestNumber });
      number = created!.number;
    }
    await tx.insert(stockRequestItems).values(
      n.items.map((line) => {
        const item = byId.get(line.inventoryItemId)!;
        return {
          businessId: input.businessId,
          requestId,
          inventoryItemId: item.id,
          itemName: item.name,
          category: item.category,
          unit: item.baseUnit,
          requestedQuantity: formatMilli(line.quantityMilli),
        };
      }),
    );
    const ref = requestRef(number);

    if (!input.submit) {
      await writeAuditLog(
        actor,
        { businessId: input.businessId, action: existing ? "stock_request.draft_updated" : "stock_request.draft_saved", entityType: "stock_request", entityId: requestId, newValues: { requestRef: ref } },
        tx,
      );
      return { replayed: false, request: await loadView(tx, input.businessId, requestId, { kind: "operator" }, actor.userId) };
    }

    await tx
      .update(stockRequests)
      .set({ status: "pending", submittedAt: new Date(), updatedAt: new Date() })
      .where(and(eq(stockRequests.id, requestId), eq(stockRequests.status, "draft")));
    await writeAuditLog(
      actor,
      {
        businessId: input.businessId,
        action: "stock_request.submitted",
        entityType: "stock_request",
        entityId: requestId,
        newValues: { requestRef: ref, priority: n.priority, items: n.items.length },
      },
      tx,
    );
    await notify(tx, input.businessId, await founderIds(tx, input.businessId, actor.userId), {
      title: `${n.priority === "urgent" ? "Urgent stock request" : "New stock request"} ${ref}`,
      body: `${requesterName} asked for ${n.items.length} ${n.items.length === 1 ? "item" : "items"}.`,
      requestId,
      dedupeKey: `sr:submitted:${requestId}`,
    });
    return { replayed: false, request: await loadView(tx, input.businessId, requestId, { kind: "operator" }, actor.userId) };
  });
}

// --------------------------------------------------------------------- cancel

export async function cancelRequest(
  actor: AuthenticatedContext,
  input: { businessId: string; requestId: string; reason: string },
) {
  assertId(input.businessId, "business");
  assertId(input.requestId, "request");
  const reason = input.reason.trim();
  if (reason.length < 3) throw new Error("Conflict: say why the request is cancelled");

  return db.transaction(async (tx) => {
    const viewer = await viewerOf(actor, input.businessId, tx);
    const [r] = await tx
      .select()
      .from(stockRequests)
      .where(and(eq(stockRequests.id, input.requestId), eq(stockRequests.businessId, input.businessId)))
      .for("update");
    if (!r) throw new Error("Not found: request not found");
    if (viewer.kind === "operator") {
      if (r.requesterUserId !== actor.userId) throw new Error("Not found: request not found");
    } else {
      await requireBusinessPermission(actor, input.businessId, "stock_requests.decide", tx);
      if (r.status === "draft") throw new Error("Not found: request not found");
    }
    if (r.status === "cancelled") {
      return { replayed: true, request: await loadView(tx, input.businessId, r.id, viewer, actor.userId) };
    }
    const issued = (await loadItems(tx, r.id)).some((i) => milli(i.issued) > 0n);
    const operatorCan = r.status === "draft" || r.status === "pending";
    const founderCan = r.status === "pending" || ((r.status === "approved" || r.status === "partially_approved") && !issued);
    if (viewer.kind === "operator" ? !operatorCan : !founderCan) {
      throw new Error(`Conflict: a request that is ${r.status.replace(/_/g, " ")} can no longer be cancelled`);
    }
    await tx
      .update(stockRequests)
      .set({ status: "cancelled", cancelledAt: new Date(), cancelledByUserId: actor.userId, cancelReason: reason, updatedAt: new Date() })
      .where(eq(stockRequests.id, r.id));
    const ref = requestRef(r.requestNumber);
    await writeAuditLog(
      actor,
      { businessId: input.businessId, action: "stock_request.cancelled", entityType: "stock_request", entityId: r.id, oldValues: { status: r.status }, newValues: { requestRef: ref, reason } },
      tx,
    );
    if (viewer.kind === "operator") {
      if (r.status !== "draft") {
        await notify(tx, input.businessId, await founderIds(tx, input.businessId, actor.userId), {
          title: `Stock request ${ref} was cancelled`,
          body: `${r.requesterName}: ${reason}`,
          requestId: r.id,
          dedupeKey: `sr:cancelled:${r.id}`,
        });
      }
    } else {
      await notify(tx, input.businessId, [r.requesterUserId], {
        title: `Your stock request ${ref} was cancelled`,
        body: reason,
        requestId: r.id,
        dedupeKey: `sr:cancelled:${r.id}`,
      });
    }
    return { replayed: false, request: await loadView(tx, input.businessId, r.id, viewer, actor.userId) };
  });
}

// ------------------------------------------------------------------- decision

type DecisionLine = { requestItemId: string; requested: string; approved: string; notApproved: string };

/** jsonb does not keep key order, so compare the values, not the text. */
function sameLines(stored: unknown, wanted: readonly DecisionLine[]): boolean {
  if (!Array.isArray(stored) || stored.length !== wanted.length) return false;
  const byId = new Map((stored as DecisionLine[]).map((l) => [l.requestItemId, l]));
  return wanted.every((w) => {
    const l = byId.get(w.requestItemId);
    return !!l && l.requested === w.requested && l.approved === w.approved && l.notApproved === w.notApproved;
  });
}

export interface DecideInput {
  businessId: string;
  requestId: string;
  intent: "approve" | "reject";
  comment?: string | null;
  lines?: DecisionLineInput[];
}

/** Approving or rejecting never touches stock. Only a fulfillment does. */
export async function decideRequest(actor: AuthenticatedContext, input: DecideInput) {
  assertId(input.businessId, "business");
  assertId(input.requestId, "request");

  return db.transaction(async (tx) => {
    await requireBusinessPermission(actor, input.businessId, "stock_requests.decide", tx);
    const [r] = await tx
      .select()
      .from(stockRequests)
      .where(and(eq(stockRequests.id, input.requestId), eq(stockRequests.businessId, input.businessId)))
      .for("update");
    if (!r || r.status === "draft") throw new Error("Not found: request not found");
    if (r.requesterUserId === actor.userId) throw new Error("Forbidden: you cannot decide your own request");

    const rows = await loadItems(tx, r.id);
    const outcome = resolveDecision(
      rows.map((i) => ({ id: i.id, requestedMilli: milli(i.requested) })),
      input.intent,
      input.comment,
      input.lines,
    );
    const linesJson = outcome.lines.map((l) => ({
      requestItemId: l.requestItemId,
      requested: formatMilli(l.requestedMilli),
      approved: formatMilli(l.approvedMilli),
      notApproved: formatMilli(l.notApprovedMilli),
    }));

    if (r.status !== "pending") {
      // A retry of the same decision by the same founder is not an error.
      const [prior] = await tx.select().from(stockRequestDecisions).where(eq(stockRequestDecisions.requestId, r.id));
      if (prior && prior.decidedByUserId === actor.userId && prior.decision === outcome.status && sameLines(prior.lines, linesJson)) {
        return { replayed: true, request: await loadView(tx, input.businessId, r.id, { kind: "founder" }, actor.userId) };
      }
      throw new Error(`Conflict: this request is already ${r.status.replace(/_/g, " ")}`);
    }

    const founderName = await nameOf(tx, actor.userId);
    const comment = input.comment?.trim() || null;
    // quantities first (allowed while pending), then the status
    for (const l of outcome.lines) {
      await tx.update(stockRequestItems).set({ approvedQuantity: formatMilli(l.approvedMilli) }).where(eq(stockRequestItems.id, l.requestItemId));
    }
    await tx.insert(stockRequestDecisions).values({
      businessId: input.businessId,
      requestId: r.id,
      decision: outcome.status,
      decidedByUserId: actor.userId,
      decidedByName: founderName,
      comment,
      lines: linesJson,
    });
    await tx
      .update(stockRequests)
      .set({ status: outcome.status, decidedByUserId: actor.userId, decidedByName: founderName, decidedAt: new Date(), decisionComment: comment, updatedAt: new Date() })
      .where(and(eq(stockRequests.id, r.id), eq(stockRequests.status, "pending")));
    const ref = requestRef(r.requestNumber);
    await writeAuditLog(
      actor,
      {
        businessId: input.businessId,
        action: `stock_request.${outcome.status}`,
        entityType: "stock_request",
        entityId: r.id,
        oldValues: { status: "pending" },
        newValues: { requestRef: ref, comment, lines: linesJson },
      },
      tx,
    );
    const word = outcome.status === "approved" ? "approved" : outcome.status === "rejected" ? "rejected" : "partly approved";
    await notify(tx, input.businessId, [r.requesterUserId], {
      title: `Your stock request ${ref} was ${word}`,
      body: comment,
      requestId: r.id,
      dedupeKey: `sr:decision:${r.id}`,
    });
    return { replayed: false, request: await loadView(tx, input.businessId, r.id, { kind: "founder" }, actor.userId) };
  });
}

// ---------------------------------------------------------------- fulfillment

export interface FulfillInput {
  businessId: string;
  requestId: string;
  clientFulfillmentId: string;
  fulfilledOn: string;
  receivedByName?: string | null;
  notes?: string | null;
  lines: FulfillLineInput[];
}

/**
 * The only place a stock request changes stock: the quantity actually issued, never the
 * requested or approved one. Every line is one stock movement that points back at the request.
 * Everything commits together or not at all.
 */
export async function fulfillRequest(actor: AuthenticatedContext, input: FulfillInput) {
  assertId(input.businessId, "business");
  assertId(input.requestId, "request");
  assertId(input.clientFulfillmentId, "fulfillment");
  if (!isRealDate(input.fulfilledOn)) throw new Error("Conflict: the fulfillment date is not a real date");
  if (input.fulfilledOn > addisDate(new Date())) throw new Error("Conflict: the fulfillment date cannot be in the future");
  const notes = input.notes?.trim() || null;

  return db.transaction(async (tx) => {
    await requireBusinessPermission(actor, input.businessId, "stock_requests.fulfill", tx);
    const [r] = await tx
      .select()
      .from(stockRequests)
      .where(and(eq(stockRequests.id, input.requestId), eq(stockRequests.businessId, input.businessId)))
      .for("update");
    if (!r || r.status === "draft") throw new Error("Not found: request not found");

    const receivedBy = input.receivedByName?.trim() || r.requesterName;
    if (receivedBy.length > 120) throw new Error("Conflict: the receiver's name is too long");

    const parsed = parseFulfillLines(input.lines);
    const hash = fulfillmentHash(input.clientFulfillmentId, r.id, input.fulfilledOn, receivedBy, notes, parsed);

    const [prior] = await tx
      .select()
      .from(stockRequestFulfillments)
      .where(and(eq(stockRequestFulfillments.businessId, input.businessId), eq(stockRequestFulfillments.clientFulfillmentId, input.clientFulfillmentId)));
    if (prior) {
      if (prior.requestId !== r.id || prior.contentHash !== hash) {
        throw new Error("Conflict: this issue was already recorded with different details");
      }
      return { replayed: true, request: await loadView(tx, input.businessId, r.id, { kind: "founder" }, actor.userId) };
    }
    if (!["approved", "partially_approved", "partially_fulfilled"].includes(r.status)) {
      throw new Error(
        r.status === "fulfilled" ? "Conflict: everything approved was already issued" : `Conflict: a ${r.status.replace(/_/g, " ")} request cannot be fulfilled`,
      );
    }
    const rows = await loadItems(tx, r.id);
    const plan = planFulfillment(
      rows.map((i) => ({ id: i.id, name: i.item_name, approvedMilli: milli(i.approved), issuedMilli: milli(i.issued) })),
      input.lines,
    );

    // Lock the stock items in a fixed order, then check every line before writing anything.
    const itemIds = plan.lines.map((l) => rows.find((i) => i.id === l.requestItemId)!.inventory_item_id).sort();
    const stockItems = await tx
      .select()
      .from(inventoryItems)
      .where(and(eq(inventoryItems.businessId, input.businessId), inArray(inventoryItems.id, itemIds)))
      .orderBy(asc(inventoryItems.id))
      .for("update");
    const stockById = new Map(stockItems.map((i) => [i.id, i]));
    for (const line of plan.lines) {
      const row = rows.find((i) => i.id === line.requestItemId)!;
      const item = stockById.get(row.inventory_item_id);
      if (!item || !item.isActive) throw new Error(`Conflict: ${row.item_name} is no longer available`);
      const summary = await computeItemStockSummary(tx, input.businessId, item.id);
      if (line.quantityMilli > summary.balanceMilli) {
        throw new Error(
          `Conflict: not enough ${item.name}. ${formatMilli(summary.balanceMilli > 0n ? summary.balanceMilli : 0n)} ${item.baseUnit} in stock, ${formatMilli(line.quantityMilli)} to issue.`,
        );
      }
    }

    const ref = requestRef(r.requestNumber);
    const [numRow] = (await tx.execute(sql`
      SELECT COALESCE(MAX(fulfillment_number), 0)::int + 1 AS n FROM stock_request_fulfillments WHERE request_id = ${r.id}`)) as unknown as Array<{ n: number }>;
    const issuerName = await nameOf(tx, actor.userId);
    const fulfillmentId = randomUUID();
    await tx.insert(stockRequestFulfillments).values({
      id: fulfillmentId,
      businessId: input.businessId,
      requestId: r.id,
      fulfillmentNumber: numRow!.n,
      clientFulfillmentId: input.clientFulfillmentId,
      contentHash: hash,
      fulfilledOn: input.fulfilledOn,
      issuedByUserId: actor.userId,
      issuedByName: issuerName,
      receivedByName: receivedBy,
      notes,
    });

    for (const line of plan.lines) {
      const row = rows.find((i) => i.id === line.requestItemId)!;
      const item = stockById.get(row.inventory_item_id)!;
      const summary = await computeItemStockSummary(tx, input.businessId, item.id);
      const basis = await costBasis(tx, input.businessId, item.id);
      const cost = averageCostMinor(basis.valuationMinor, basis.balanceMilli, line.quantityMilli);
      const lineId = randomUUID();
      const movementId = randomUUID();
      await tx.insert(inventoryStockMovements).values({
        id: movementId,
        businessId: input.businessId,
        inventoryItemId: item.id,
        sourceType: "stock_issue",
        sourceId: lineId,
        movementType: "stock_issue",
        quantityDelta: formatMilli(-line.quantityMilli),
        unit: item.baseUnit,
        reason: `Stock request ${ref}, issue ${numRow!.n}`,
        reference: ref,
        unitCost: null,
        totalCost: cost ? `${cost.totalMinor / 100n}.${(cost.totalMinor % 100n).toString().padStart(2, "0")}` : null,
        balanceBefore: formatMilli(summary.balanceMilli),
        balanceAfter: formatMilli(summary.balanceMilli - line.quantityMilli),
        journalEntryId: null,
        requestHash: hash,
        idempotencyKey: `stock_issue:${fulfillmentId}:${line.requestItemId}`,
        createdByUserId: actor.userId,
      });
      await tx.insert(stockRequestFulfillmentItems).values({
        id: lineId,
        businessId: input.businessId,
        fulfillmentId,
        requestItemId: line.requestItemId,
        inventoryItemId: item.id,
        quantity: formatMilli(line.quantityMilli),
        unit: item.baseUnit,
        movementId,
      });
    }

    await tx
      .update(stockRequests)
      .set({ status: plan.statusAfter, updatedAt: new Date() })
      .where(eq(stockRequests.id, r.id));
    await writeAuditLog(
      actor,
      {
        businessId: input.businessId,
        action: "stock_request.fulfilled",
        entityType: "stock_request",
        entityId: r.id,
        oldValues: { status: r.status },
        newValues: {
          requestRef: ref,
          fulfillment: numRow!.n,
          status: plan.statusAfter,
          lines: plan.lines.map((l) => ({ requestItemId: l.requestItemId, issued: formatMilli(l.quantityMilli) })),
        },
      },
      tx,
    );
    await notify(tx, input.businessId, [r.requesterUserId], {
      title: plan.statusAfter === "fulfilled" ? `Supplies for ${ref} were issued` : `Some supplies for ${ref} were issued`,
      body: "Please confirm that you received them.",
      requestId: r.id,
      dedupeKey: `sr:fulfilled:${fulfillmentId}`,
    });
    return { replayed: false, request: await loadView(tx, input.businessId, r.id, { kind: "founder" }, actor.userId) };
  });
}

// --------------------------------------------------------------- confirmation

export async function confirmReceipt(
  actor: AuthenticatedContext,
  input: { businessId: string; requestId: string; fulfillmentId: string; note?: string | null },
) {
  assertId(input.businessId, "business");
  assertId(input.requestId, "request");
  assertId(input.fulfillmentId, "fulfillment");
  const note = input.note?.trim() || null;
  if (note && note.length > 500) throw new Error("Conflict: the note is too long");

  return db.transaction(async (tx) => {
    await requireBusinessRole(actor, input.businessId, OPERATOR_ROLES, tx);
    const [r] = await tx
      .select()
      .from(stockRequests)
      .where(and(eq(stockRequests.id, input.requestId), eq(stockRequests.businessId, input.businessId)))
      .for("update");
    if (!r || r.requesterUserId !== actor.userId) throw new Error("Not found: request not found");
    const [f] = await tx
      .select()
      .from(stockRequestFulfillments)
      .where(and(eq(stockRequestFulfillments.id, input.fulfillmentId), eq(stockRequestFulfillments.requestId, r.id)))
      .for("update");
    if (!f) throw new Error("Not found: this issue was not found");
    if (f.confirmedAt) {
      return { replayed: true, request: await loadView(tx, input.businessId, r.id, { kind: "operator" }, actor.userId) };
    }
    await tx
      .update(stockRequestFulfillments)
      .set({ confirmedAt: new Date(), confirmedByUserId: actor.userId, confirmationNote: note })
      .where(eq(stockRequestFulfillments.id, f.id));
    const ref = requestRef(r.requestNumber);
    await writeAuditLog(
      actor,
      { businessId: input.businessId, action: "stock_request.received", entityType: "stock_request", entityId: r.id, newValues: { requestRef: ref, fulfillment: f.fulfillmentNumber, note } },
      tx,
    );
    await notify(tx, input.businessId, [f.issuedByUserId], {
      title: `${r.requesterName} confirmed receiving supplies for ${ref}`,
      body: note,
      requestId: r.id,
      dedupeKey: `sr:received:${f.id}`,
    });
    return { replayed: false, request: await loadView(tx, input.businessId, r.id, { kind: "operator" }, actor.userId) };
  });
}

// ---------------------------------------------------------------------- reads

export async function getRequest(actor: AuthenticatedContext, businessId: string, requestId: string) {
  assertId(requestId, "request");
  const viewer = await viewerOf(actor, businessId);
  const view = await loadView(db, businessId, requestId, viewer, actor.userId);
  if (!view) throw new Error("Not found: request not found");
  return { request: view };
}

export const LIST_STATUSES = [
  "draft", "pending", "approved", "partially_approved", "rejected", "awaiting_fulfillment",
  "partially_fulfilled", "fulfilled", "cancelled",
] as const;

export interface ListRequestsInput {
  businessId: string;
  status?: string;
  q?: string;
  from?: string;
  to?: string;
  limit?: number;
  offset?: number;
}

export async function listRequests(actor: AuthenticatedContext, input: ListRequestsInput) {
  const viewer = await viewerOf(actor, input.businessId);
  const limit = Math.min(Math.max(Math.trunc(input.limit ?? 50), 1), 100);
  const offset = Math.max(Math.trunc(input.offset ?? 0), 0);
  if (input.status && !(LIST_STATUSES as readonly string[]).includes(input.status)) throw new Error("Conflict: unknown status filter");
  if (input.from && !isRealDate(input.from)) throw new Error("Conflict: the from date is not a real date");
  if (input.to && !isRealDate(input.to)) throw new Error("Conflict: the to date is not a real date");

  const conds = [sql`r.business_id = ${input.businessId}`];
  if (viewer.kind === "operator") conds.push(sql`r.requester_user_id = ${actor.userId}`);
  else conds.push(sql`r.status <> 'draft'`);
  if (input.status === "awaiting_fulfillment") {
    conds.push(sql`r.status IN ('approved', 'partially_approved') AND NOT EXISTS (SELECT 1 FROM stock_request_fulfillments f WHERE f.request_id = r.id)`);
  } else if (input.status) conds.push(sql`r.status = ${input.status}`);
  if (input.from) conds.push(sql`r.request_date >= ${input.from}::date`);
  if (input.to) conds.push(sql`r.request_date <= ${input.to}::date`);
  const q = input.q?.trim();
  if (q) {
    const like = `%${q.replace(/[\\%_]/g, (c) => `\\${c}`)}%`;
    conds.push(sql`('SR-' || lpad(r.request_number::text, 5, '0') ILIKE ${like} OR r.requester_name ILIKE ${like})`);
  }
  const where = sql.join(conds, sql` AND `);
  const rows = (await db.execute(sql`
    SELECT r.id::text AS id, r.request_number, r.client_request_id::text AS client_request_id, r.requester_name,
           r.request_date::text AS request_date, r.priority, r.status, r.submitted_at, r.updated_at, r.created_at,
           (SELECT COUNT(*)::int FROM stock_request_fulfillments f WHERE f.request_id = r.id) AS fulfillments,
           (SELECT COUNT(*)::int FROM stock_request_fulfillments f WHERE f.request_id = r.id AND f.confirmed_at IS NULL) AS unconfirmed
      FROM stock_requests r
     WHERE ${where}
     ORDER BY COALESCE(r.submitted_at, r.created_at) DESC, r.id DESC
     LIMIT ${limit} OFFSET ${offset}`)) as unknown as Array<{
    id: string; request_number: string; client_request_id: string; requester_name: string; request_date: string;
    priority: string; status: RequestStatus; submitted_at: string | null; updated_at: string; created_at: string;
    fulfillments: number; unconfirmed: number;
  }>;
  const ids = rows.map((r) => r.id);
  const itemRows = ids.length
    ? ((await db.execute(sql`
        SELECT i.request_id::text AS request_id, i.item_name, i.unit, i.requested_quantity::text AS requested,
               i.approved_quantity::text AS approved,
               COALESCE((SELECT SUM(fi.quantity) FROM stock_request_fulfillment_items fi WHERE fi.request_item_id = i.id), 0)::text AS issued
          FROM stock_request_items i
         WHERE i.request_id IN (${sql.join(ids.map((id) => sql`${id}`), sql`, `)})
         ORDER BY lower(i.item_name)`)) as unknown as Array<{
        request_id: string; item_name: string; unit: string; requested: string; approved: string | null; issued: string;
      }>)
    : [];
  return {
    requests: rows.map((r) => {
      const items = itemRows
        .filter((i) => i.request_id === r.id)
        .map((i) => ({
          name: i.item_name,
          unit: i.unit,
          requested: formatMilli(milli(i.requested)),
          approved: i.approved === null ? null : formatMilli(milli(i.approved)),
          issued: formatMilli(milli(i.issued)),
        }));
      return {
        id: r.id,
        requestRef: requestRef(Number(r.request_number)),
        clientRequestId: r.client_request_id,
        requesterName: r.requester_name,
        requestDate: r.request_date,
        priority: r.priority,
        status: r.status,
        stage: stageOf(r.status, r.fulfillments > 0),
        submittedAt: r.submitted_at,
        updatedAt: r.updated_at,
        itemCount: items.length,
        items,
        awaitingConfirmation: r.unconfirmed,
      };
    }),
    hasMore: rows.length === limit,
  };
}

export async function requestSummary(actor: AuthenticatedContext, businessId: string) {
  const viewer = await viewerOf(actor, businessId);
  const scope = viewer.kind === "operator" ? sql`AND r.requester_user_id = ${actor.userId}` : sql`AND r.status <> 'draft'`;
  const [c] = (await db.execute(sql`
    SELECT COUNT(*) FILTER (WHERE r.status = 'draft')::int AS draft,
           COUNT(*) FILTER (WHERE r.status = 'pending')::int AS pending,
           COUNT(*) FILTER (WHERE r.status = 'approved')::int AS approved,
           COUNT(*) FILTER (WHERE r.status = 'partially_approved')::int AS partially_approved,
           COUNT(*) FILTER (WHERE r.status IN ('approved', 'partially_approved')
                              AND NOT EXISTS (SELECT 1 FROM stock_request_fulfillments f WHERE f.request_id = r.id))::int AS awaiting_fulfillment,
           COUNT(*) FILTER (WHERE r.status = 'partially_fulfilled')::int AS partially_fulfilled,
           COUNT(*) FILTER (WHERE r.status = 'fulfilled')::int AS fulfilled,
           COUNT(*) FILTER (WHERE r.status = 'rejected')::int AS rejected,
           COUNT(*) FILTER (WHERE r.status = 'cancelled')::int AS cancelled,
           COUNT(*) FILTER (WHERE r.status = 'pending' AND r.priority = 'urgent')::int AS urgent_pending,
           MIN(r.submitted_at) FILTER (WHERE r.status = 'pending') AS oldest_pending,
           COUNT(*) FILTER (WHERE EXISTS (SELECT 1 FROM stock_request_fulfillments f WHERE f.request_id = r.id AND f.confirmed_at IS NULL))::int AS awaiting_confirmation
      FROM stock_requests r
     WHERE r.business_id = ${businessId} ${scope}`)) as unknown as Array<Record<string, number | string | null>>;
  const recent = await listRequests(actor, { businessId, limit: 5 });
  return {
    scope: viewer.kind === "operator" ? "mine" : "business",
    counts: {
      draft: Number(c?.draft ?? 0),
      pending: Number(c?.pending ?? 0),
      approved: Number(c?.approved ?? 0),
      partiallyApproved: Number(c?.partially_approved ?? 0),
      awaitingFulfillment: Number(c?.awaiting_fulfillment ?? 0),
      partiallyFulfilled: Number(c?.partially_fulfilled ?? 0),
      fulfilled: Number(c?.fulfilled ?? 0),
      rejected: Number(c?.rejected ?? 0),
      cancelled: Number(c?.cancelled ?? 0),
      urgentPending: Number(c?.urgent_pending ?? 0),
      awaitingConfirmation: Number(c?.awaiting_confirmation ?? 0),
    },
    oldestPendingSince: c?.oldest_pending ?? null,
    recent: recent.requests,
  };
}

export const HISTORY_KINDS = ["submitted", "approved", "partially_approved", "rejected", "fulfilled", "cancelled", "received"] as const;

/** Every recorded event on the requests this person may see, newest first. Read only. */
export async function requestHistory(
  actor: AuthenticatedContext,
  input: { businessId: string; kind?: string; q?: string; from?: string; to?: string; limit?: number; offset?: number },
) {
  const viewer = await viewerOf(actor, input.businessId);
  const limit = Math.min(Math.max(Math.trunc(input.limit ?? 50), 1), 100);
  const offset = Math.max(Math.trunc(input.offset ?? 0), 0);
  if (input.kind && !(HISTORY_KINDS as readonly string[]).includes(input.kind)) throw new Error("Conflict: unknown history filter");
  if (input.from && !isRealDate(input.from)) throw new Error("Conflict: the from date is not a real date");
  if (input.to && !isRealDate(input.to)) throw new Error("Conflict: the to date is not a real date");

  const conds = [sql`a.business_id = ${input.businessId}`, sql`a.entity_type = 'stock_request'`, sql`a.action NOT IN ('stock_request.draft_saved', 'stock_request.draft_updated')`];
  if (viewer.kind === "operator") conds.push(sql`r.requester_user_id = ${actor.userId}`);
  else conds.push(sql`r.status <> 'draft'`);
  if (input.kind) conds.push(sql`a.action = ${`stock_request.${input.kind}`}`);
  if (input.from) conds.push(sql`(a.created_at AT TIME ZONE 'Africa/Addis_Ababa')::date >= ${input.from}::date`);
  if (input.to) conds.push(sql`(a.created_at AT TIME ZONE 'Africa/Addis_Ababa')::date <= ${input.to}::date`);
  const q = input.q?.trim();
  if (q) {
    const like = `%${q.replace(/[\\%_]/g, (c) => `\\${c}`)}%`;
    conds.push(sql`('SR-' || lpad(r.request_number::text, 5, '0') ILIKE ${like} OR r.requester_name ILIKE ${like})`);
  }
  const rows = (await db.execute(sql`
    SELECT a.id::text AS id, a.action, a.created_at, COALESCE(p.full_name, 'Team member') AS actor_name,
           r.id::text AS request_id, r.request_number, r.requester_name
      FROM audit_logs a
      JOIN stock_requests r ON r.id = a.entity_id AND r.business_id = a.business_id
      LEFT JOIN profiles p ON p.id = a.actor_user_id
     WHERE ${sql.join(conds, sql` AND `)}
     ORDER BY a.created_at DESC, a.id DESC
     LIMIT ${limit} OFFSET ${offset}`)) as unknown as Array<{
    id: string; action: string; created_at: string; actor_name: string; request_id: string; request_number: string; requester_name: string;
  }>;
  return {
    events: rows.map((e) => ({
      id: e.id,
      action: e.action.replace("stock_request.", ""),
      label: ACTION_LABELS[e.action] ?? e.action,
      createdAt: e.created_at,
      actorName: e.actor_name,
      requestId: e.request_id,
      requestRef: requestRef(Number(e.request_number)),
      requesterName: e.requester_name,
    })),
    hasMore: rows.length === limit,
  };
}
