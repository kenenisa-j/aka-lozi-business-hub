import { createHash } from "node:crypto";
import { formatMilli, parseMilli } from "../production/production-rules.ts";

export { formatMilli, parseMilli };

/** Pure stock request rules: no database, no framework. */

export const MAX_ITEMS = 40;
export const PRIORITIES = ["normal", "urgent"] as const;
export type Priority = (typeof PRIORITIES)[number];

export type RequestStatus =
  | "draft"
  | "pending"
  | "approved"
  | "partially_approved"
  | "rejected"
  | "partially_fulfilled"
  | "fulfilled"
  | "cancelled";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export function isRealDate(value: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const d = new Date(`${value}T00:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === value;
}

export const requestRef = (n: number) => `SR-${String(n).padStart(5, "0")}`;

// ----------------------------------------------------------------- the request

export interface RequestInput {
  clientRequestId: string;
  requestDate: string;
  priority?: string | null;
  reason: string;
  notes?: string | null;
  items: Array<{ inventoryItemId: string; quantity: string; unit: string }>;
}

export interface NormalizedRequest {
  requestDate: string;
  priority: Priority;
  reason: string;
  notes: string | null;
  items: Array<{ inventoryItemId: string; quantityMilli: bigint; unit: string }>;
}

export function normalizeRequest(input: RequestInput): NormalizedRequest {
  if (!UUID.test(input.clientRequestId)) throw new Error("Conflict: the request id is not valid");
  if (!isRealDate(input.requestDate)) throw new Error("Conflict: the request date is not a real date");
  const priority = (input.priority ?? "normal") as Priority;
  if (!PRIORITIES.includes(priority)) throw new Error("Conflict: priority must be normal or urgent");
  const reason = String(input.reason ?? "").trim();
  if (reason.length < 3) throw new Error("Conflict: say why the supplies are needed");
  if (reason.length > 500) throw new Error("Conflict: the reason is too long");
  const notes = input.notes?.trim() ? input.notes.trim() : null;
  if (notes && notes.length > 1000) throw new Error("Conflict: the notes are too long");
  if (input.items.length === 0) throw new Error("Conflict: add at least one item");
  if (input.items.length > MAX_ITEMS) throw new Error(`Conflict: a request can have at most ${MAX_ITEMS} items`);
  const seen = new Set<string>();
  const items = input.items.map((line) => {
    if (!UUID.test(line.inventoryItemId)) throw new Error("Conflict: an item is not valid");
    if (seen.has(line.inventoryItemId)) throw new Error("Conflict: an item is listed twice. Combine the quantities.");
    seen.add(line.inventoryItemId);
    const unit = String(line.unit ?? "").trim();
    if (!unit) throw new Error("Conflict: every item needs its unit");
    return { inventoryItemId: line.inventoryItemId, quantityMilli: parseMilli(line.quantity, "a quantity"), unit };
  });
  return { requestDate: input.requestDate, priority, reason, notes, items };
}

export function requestHash(clientRequestId: string, n: NormalizedRequest): string {
  return createHash("sha256")
    .update(
      JSON.stringify({
        c: clientRequestId,
        d: n.requestDate,
        p: n.priority,
        r: n.reason,
        n: n.notes,
        i: [...n.items]
          .sort((a, b) => a.inventoryItemId.localeCompare(b.inventoryItemId))
          .map((i) => [i.inventoryItemId, i.quantityMilli.toString(), i.unit]),
      }),
    )
    .digest("hex");
}

// ------------------------------------------------------------------ the decision

export interface DecisionLineInput {
  requestItemId: string;
  approvedQuantity: string;
}

export interface DecisionItem {
  id: string;
  requestedMilli: bigint;
}

export interface DecisionResult {
  status: "approved" | "partially_approved" | "rejected";
  lines: Array<{ requestItemId: string; requestedMilli: bigint; approvedMilli: bigint; notApprovedMilli: bigint }>;
}

/**
 * `intent` is what the founder chose. Approving without quantities approves everything requested.
 * Approving less than requested anywhere makes it a partial approval and needs a comment.
 */
export function resolveDecision(
  items: readonly DecisionItem[],
  intent: "approve" | "reject",
  comment: string | null | undefined,
  lines: readonly DecisionLineInput[] | undefined,
): DecisionResult {
  const text = comment?.trim() ?? "";
  if (intent === "reject") {
    if (text.length < 3) throw new Error("Conflict: a rejection needs a reason");
    return {
      status: "rejected",
      lines: items.map((i) => ({ requestItemId: i.id, requestedMilli: i.requestedMilli, approvedMilli: 0n, notApprovedMilli: i.requestedMilli })),
    };
  }
  const byId = new Map<string, bigint>();
  for (const l of lines ?? []) {
    if (!items.some((i) => i.id === l.requestItemId)) throw new Error("Conflict: a line does not belong to this request");
    if (byId.has(l.requestItemId)) throw new Error("Conflict: an item is listed twice");
    byId.set(l.requestItemId, parseMilli(l.approvedQuantity, "an approved quantity", true));
  }
  const result = items.map((i) => {
    const approved = byId.get(i.id) ?? (lines && lines.length > 0 ? 0n : i.requestedMilli);
    if (approved > i.requestedMilli) throw new Error("Conflict: you cannot approve more than was requested");
    return { requestItemId: i.id, requestedMilli: i.requestedMilli, approvedMilli: approved, notApprovedMilli: i.requestedMilli - approved };
  });
  const total = result.reduce((s, r) => s + r.approvedMilli, 0n);
  if (total === 0n) throw new Error("Conflict: nothing is approved. Reject the request instead.");
  const partial = result.some((r) => r.notApprovedMilli > 0n);
  if (partial && text.length < 3) throw new Error("Conflict: say why part of the request is not approved");
  return { status: partial ? "partially_approved" : "approved", lines: result };
}

// --------------------------------------------------------------- the fulfillment

export interface FulfillItem {
  id: string;
  name: string;
  approvedMilli: bigint;
  issuedMilli: bigint;
}

export interface FulfillLineInput {
  requestItemId: string;
  quantity: string;
}

export interface FulfillPlan {
  lines: Array<{ requestItemId: string; quantityMilli: bigint }>;
  /** What the request will be after this issue. */
  statusAfter: "partially_fulfilled" | "fulfilled";
}

export function planFulfillment(items: readonly FulfillItem[], lines: readonly FulfillLineInput[]): FulfillPlan {
  if (lines.length === 0) throw new Error("Conflict: enter the quantity issued for at least one item");
  const seen = new Set<string>();
  const plan = lines.map((l) => {
    const item = items.find((i) => i.id === l.requestItemId);
    if (!item) throw new Error("Conflict: a line does not belong to this request");
    if (seen.has(l.requestItemId)) throw new Error("Conflict: an item is listed twice");
    seen.add(l.requestItemId);
    const quantityMilli = parseMilli(l.quantity, `the quantity of ${item.name}`);
    const outstanding = item.approvedMilli - item.issuedMilli;
    if (quantityMilli > outstanding) {
      throw new Error(
        `Conflict: only ${formatMilli(outstanding)} of ${item.name} is still approved to be issued. A new approval is needed for more.`,
      );
    }
    return { requestItemId: l.requestItemId, quantityMilli };
  });
  const issuedNow = new Map(plan.map((p) => [p.requestItemId, p.quantityMilli]));
  const allDone = items.every((i) => i.approvedMilli - i.issuedMilli - (issuedNow.get(i.id) ?? 0n) <= 0n);
  return { lines: plan, statusAfter: allDone ? "fulfilled" : "partially_fulfilled" };
}

/** Reads the quantities only. Whether they fit the approval is checked by planFulfillment. */
export function parseFulfillLines(lines: readonly FulfillLineInput[]): Array<{ requestItemId: string; quantityMilli: bigint }> {
  if (lines.length === 0) throw new Error("Conflict: enter the quantity issued for at least one item");
  const seen = new Set<string>();
  return lines.map((l) => {
    if (!UUID.test(l.requestItemId)) throw new Error("Conflict: a line is not valid");
    if (seen.has(l.requestItemId)) throw new Error("Conflict: an item is listed twice");
    seen.add(l.requestItemId);
    return { requestItemId: l.requestItemId, quantityMilli: parseMilli(l.quantity, "a quantity") };
  });
}

export function fulfillmentHash(
  clientFulfillmentId: string,
  requestId: string,
  date: string,
  receivedBy: string,
  notes: string | null,
  lines: ReadonlyArray<{ requestItemId: string; quantityMilli: bigint }>,
): string {
  return createHash("sha256")
    .update(
      JSON.stringify({
        c: clientFulfillmentId,
        r: requestId,
        d: date,
        b: receivedBy,
        n: notes,
        l: [...lines].sort((a, b) => a.requestItemId.localeCompare(b.requestItemId)).map((l) => [l.requestItemId, l.quantityMilli.toString()]),
      }),
    )
    .digest("hex");
}

// ------------------------------------------------------------------ presentation

/** "Awaiting fulfillment" is an approved request that nothing has been issued for yet. */
export function stageOf(status: RequestStatus, issuedAnything: boolean): string {
  return (status === "approved" || status === "partially_approved") && !issuedAnything ? "awaiting_fulfillment" : status;
}

export const ACTION_LABELS: Record<string, string> = {
  "stock_request.draft_saved": "Draft saved",
  "stock_request.draft_updated": "Draft updated",
  "stock_request.submitted": "Submitted",
  "stock_request.approved": "Approved",
  "stock_request.partially_approved": "Partly approved",
  "stock_request.rejected": "Rejected",
  "stock_request.cancelled": "Cancelled",
  "stock_request.fulfilled": "Supplies issued",
  "stock_request.received": "Receipt confirmed",
};
