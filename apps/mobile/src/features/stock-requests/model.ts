import { fmtMilli, toMilli } from "@/features/production/model";
import type { OutboxEntry, OutboxStatus } from "@/offline/outbox";

/** Pure stock request logic for the phone: parsing, checking, request building, offline records. */

export const REQUEST_TAG = "stock.request";

export type RequestStatus =
  | "draft"
  | "pending"
  | "approved"
  | "partially_approved"
  | "rejected"
  | "partially_fulfilled"
  | "fulfilled"
  | "cancelled";

export const STATUS_LABELS: Record<string, string> = {
  draft: "Draft",
  pending: "Waiting for approval",
  approved: "Approved",
  partially_approved: "Partly approved",
  rejected: "Rejected",
  awaiting_fulfillment: "Waiting for supplies",
  partially_fulfilled: "Partly issued",
  fulfilled: "Fulfilled",
  cancelled: "Cancelled",
};

export const CATEGORY_LABELS: Record<string, string> = {
  peanuts: "Raw materials",
  other_raw_materials: "Ingredients",
  packaging_materials: "Packaging",
  jars_and_lids: "Packaging",
  labels: "Packaging",
  finished_products: "Finished products",
  production_equipment: "Equipment",
  maintenance_materials: "Maintenance",
  other_business_supplies: "Other supplies",
};
export const categoryLabel = (key: string) => CATEGORY_LABELS[key] ?? "Other";

// -------------------------------------------------------------------- parsing

type Rec = Record<string, unknown>;
const rec = (v: unknown): Rec | null => (typeof v === "object" && v !== null && !Array.isArray(v) ? (v as Rec) : null);
const str = (v: unknown): string | null => (typeof v === "string" ? v : null);
const strOr = (v: unknown, fallback = ""): string => (typeof v === "string" ? v : fallback);
const num = (v: unknown): number => (typeof v === "number" && Number.isFinite(v) ? v : 0);
const list = (v: unknown): Rec[] => (Array.isArray(v) ? v.flatMap((x) => (rec(x) ? [rec(x) as Rec] : [])) : []);

function invalid(): Error {
  const error = new Error("AKA LOZI sent an unexpected stock request response.");
  error.name = "InvalidPayloadError";
  return error;
}

export interface RequestableItem {
  id: string;
  itemCode: string;
  name: string;
  category: string;
  unit: string;
  isFinishedProduct: boolean;
}

export function parseRequestableItems(payload: unknown): RequestableItem[] {
  const root = rec(payload);
  if (!root || !Array.isArray(root.items)) throw invalid();
  return list(root.items).flatMap((r) => {
    const id = str(r.id);
    const name = str(r.name);
    if (!id || !name) return [];
    return [{ id, itemCode: strOr(r.itemCode), name, category: strOr(r.category, "other"), unit: strOr(r.unit), isFinishedProduct: r.isFinishedProduct === true }];
  });
}

export interface ListLine {
  name: string;
  unit: string;
  requested: string;
  approved: string | null;
  issued: string;
}

export interface RequestListItem {
  id: string;
  requestRef: string;
  clientRequestId: string;
  requesterName: string;
  requestDate: string;
  priority: string;
  status: RequestStatus;
  stage: string;
  submittedAt: string | null;
  updatedAt: string;
  itemCount: number;
  items: ListLine[];
  awaitingConfirmation: number;
}

function parseRows(v: unknown): RequestListItem[] {
  return list(v).flatMap((r) => {
    const id = str(r.id);
    if (!id) return [];
    return [
      {
        id,
        requestRef: strOr(r.requestRef, "Request"),
        clientRequestId: strOr(r.clientRequestId),
        requesterName: strOr(r.requesterName),
        requestDate: strOr(r.requestDate),
        priority: strOr(r.priority, "normal"),
        status: strOr(r.status, "pending") as RequestStatus,
        stage: strOr(r.stage, strOr(r.status, "pending")),
        submittedAt: str(r.submittedAt),
        updatedAt: strOr(r.updatedAt),
        itemCount: num(r.itemCount),
        items: list(r.items).map((i) => ({
          name: strOr(i.name),
          unit: strOr(i.unit),
          requested: strOr(i.requested, "0"),
          approved: str(i.approved),
          issued: strOr(i.issued, "0"),
        })),
        awaitingConfirmation: num(r.awaitingConfirmation),
      },
    ];
  });
}

export function parseRequestList(payload: unknown): RequestListItem[] {
  const root = rec(payload);
  if (!root || !Array.isArray(root.requests)) throw invalid();
  return parseRows(root.requests);
}

export interface RequestSummary {
  scope: "mine" | "business";
  counts: {
    draft: number;
    pending: number;
    approved: number;
    partiallyApproved: number;
    awaitingFulfillment: number;
    partiallyFulfilled: number;
    fulfilled: number;
    rejected: number;
    cancelled: number;
    urgentPending: number;
    awaitingConfirmation: number;
  };
  oldestPendingSince: string | null;
  recent: RequestListItem[];
}

export function parseSummary(payload: unknown): RequestSummary {
  const root = rec(payload);
  const c = rec(root?.counts);
  if (!root || !c) throw invalid();
  return {
    scope: root.scope === "business" ? "business" : "mine",
    counts: {
      draft: num(c.draft),
      pending: num(c.pending),
      approved: num(c.approved),
      partiallyApproved: num(c.partiallyApproved),
      awaitingFulfillment: num(c.awaitingFulfillment),
      partiallyFulfilled: num(c.partiallyFulfilled),
      fulfilled: num(c.fulfilled),
      rejected: num(c.rejected),
      cancelled: num(c.cancelled),
      urgentPending: num(c.urgentPending),
      awaitingConfirmation: num(c.awaitingConfirmation),
    },
    oldestPendingSince: str(root.oldestPendingSince),
    recent: parseRows(root.recent),
  };
}

export interface DetailItem {
  id: string;
  inventoryItemId: string;
  name: string;
  category: string;
  unit: string;
  requested: string;
  approved: string | null;
  issued: string;
  outstanding: string | null;
  notApproved: string | null;
}

export interface DetailFulfillment {
  id: string;
  number: number;
  fulfilledOn: string;
  issuedByName: string;
  receivedByName: string;
  notes: string | null;
  createdAt: string;
  confirmedAt: string | null;
  confirmationNote: string | null;
  lines: Array<{ id: string; name: string; quantity: string; unit: string }>;
}

export interface RequestDetail {
  id: string;
  requestRef: string;
  clientRequestId: string;
  requesterName: string;
  requestDate: string;
  priority: string;
  reason: string;
  notes: string | null;
  status: RequestStatus;
  stage: string;
  submittedAt: string | null;
  updatedAt: string;
  decision: { decision: string; decidedByName: string; decidedAt: string; comment: string | null } | null;
  cancellation: { cancelledAt: string; reason: string | null; byRequester: boolean } | null;
  items: DetailItem[];
  fulfillments: DetailFulfillment[];
  awaitingConfirmation: number;
  events: Array<{ id: string; label: string; createdAt: string; actorName: string }>;
}

export function parseRequestDetail(payload: unknown): RequestDetail {
  const r = rec(rec(payload)?.request);
  const id = r ? str(r.id) : null;
  if (!r || !id) throw invalid();
  const d = rec(r.decision);
  const x = rec(r.cancellation);
  return {
    id,
    requestRef: strOr(r.requestRef, "Request"),
    clientRequestId: strOr(r.clientRequestId),
    requesterName: strOr(r.requesterName),
    requestDate: strOr(r.requestDate),
    priority: strOr(r.priority, "normal"),
    reason: strOr(r.reason),
    notes: str(r.notes),
    status: strOr(r.status, "pending") as RequestStatus,
    stage: strOr(r.stage, strOr(r.status, "pending")),
    submittedAt: str(r.submittedAt),
    updatedAt: strOr(r.updatedAt),
    decision: d
      ? { decision: strOr(d.decision), decidedByName: strOr(d.decidedByName), decidedAt: strOr(d.decidedAt), comment: str(d.comment) }
      : null,
    cancellation: x ? { cancelledAt: strOr(x.cancelledAt), reason: str(x.reason), byRequester: x.byRequester === true } : null,
    items: list(r.items).map((i) => ({
      id: strOr(i.id),
      inventoryItemId: strOr(i.inventoryItemId),
      name: strOr(i.name),
      category: strOr(i.category),
      unit: strOr(i.unit),
      requested: strOr(i.requested, "0"),
      approved: str(i.approved),
      issued: strOr(i.issued, "0"),
      outstanding: str(i.outstanding),
      notApproved: str(i.notApproved),
    })),
    fulfillments: list(r.fulfillments).map((f) => ({
      id: strOr(f.id),
      number: num(f.number),
      fulfilledOn: strOr(f.fulfilledOn),
      issuedByName: strOr(f.issuedByName),
      receivedByName: strOr(f.receivedByName),
      notes: str(f.notes),
      createdAt: strOr(f.createdAt),
      confirmedAt: str(f.confirmedAt),
      confirmationNote: str(f.confirmationNote),
      lines: list(f.lines).map((l) => ({ id: strOr(l.id), name: strOr(l.name), quantity: strOr(l.quantity, "0"), unit: strOr(l.unit) })),
    })),
    awaitingConfirmation: num(r.awaitingConfirmation),
    events: list(r.events).map((e) => ({ id: strOr(e.id), label: strOr(e.label), createdAt: strOr(e.createdAt), actorName: strOr(e.actorName) })),
  };
}

export interface HistoryEvent {
  id: string;
  action: string;
  label: string;
  createdAt: string;
  actorName: string;
  requestId: string;
  requestRef: string;
  requesterName: string;
}

export function parseHistory(payload: unknown): HistoryEvent[] {
  const root = rec(payload);
  if (!root || !Array.isArray(root.events)) throw invalid();
  return list(root.events).flatMap((e) => {
    const id = str(e.id);
    if (!id) return [];
    return [
      {
        id,
        action: strOr(e.action),
        label: strOr(e.label),
        createdAt: strOr(e.createdAt),
        actorName: strOr(e.actorName),
        requestId: strOr(e.requestId),
        requestRef: strOr(e.requestRef),
        requesterName: strOr(e.requesterName),
      },
    ];
  });
}

// ------------------------------------------------------------ the local draft

export interface DraftLine {
  inventoryItemId: string;
  name: string;
  category: string;
  unit: string;
  quantity: string;
}

export interface RequestDraft {
  clientRequestId: string;
  requestDate: string;
  priority: "normal" | "urgent";
  reason: string;
  notes: string;
  items: DraftLine[];
}

export function emptyDraft(clientRequestId: string, today: string): RequestDraft {
  return { clientRequestId, requestDate: today, priority: "normal", reason: "", notes: "", items: [] };
}

export interface Problem {
  message: string;
}

/** Everything that stops a request from being sent. Units come from the item, so they always match. */
export function draftProblems(draft: RequestDraft): Problem[] {
  const out: Problem[] = [];
  if (!/^\d{4}-\d{2}-\d{2}$/.test(draft.requestDate)) out.push({ message: "Choose the request date." });
  if (draft.items.length === 0) out.push({ message: "Add at least one item." });
  for (const line of draft.items) {
    const q = toMilli(line.quantity);
    if (q === null || q <= BigInt(0)) out.push({ message: `${line.name}: enter a quantity above zero.` });
  }
  if (draft.reason.trim().length < 3) out.push({ message: "Say why the supplies are needed." });
  return out;
}

export interface RequestBody extends Record<string, unknown> {
  clientRequestId: string;
  requestDate: string;
  priority: string;
  reason: string;
  notes: string | null;
  submit: boolean;
  items: Array<{ inventoryItemId: string; quantity: string; unit: string }>;
}

export function buildRequestBody(draft: RequestDraft, submit: boolean): RequestBody {
  return {
    clientRequestId: draft.clientRequestId,
    requestDate: draft.requestDate,
    priority: draft.priority,
    reason: draft.reason.trim(),
    notes: draft.notes.trim() || null,
    submit,
    items: draft.items.map((l) => ({ inventoryItemId: l.inventoryItemId, quantity: fmtMilli(toMilli(l.quantity) ?? BigInt(0)), unit: l.unit })),
  };
}

export function buildRequestCall(businessId: string, body: RequestBody) {
  return {
    call: {
      businessId,
      method: "POST" as const,
      path: `/api/v1/businesses/${encodeURIComponent(businessId)}/stock-requests`,
      body,
      idempotencyKey: body.clientRequestId,
      tag: REQUEST_TAG,
      refId: body.clientRequestId,
    },
    display: {
      title: `Stock request: ${body.items.length} ${body.items.length === 1 ? "item" : "items"}`,
      subtitle: body.reason,
    },
  };
}

// ------------------------------------------------- requests waiting on the phone

export type SyncState = "waiting" | "needs_attention" | "not_sent";

export const SYNC_LABELS: Record<SyncState, string> = {
  waiting: "Waiting to sync",
  needs_attention: "Needs attention",
  not_sent: "Not sent",
};

export function syncStateOf(status: OutboxStatus): SyncState {
  return status === "conflict" ? "needs_attention" : status === "failed" ? "not_sent" : "waiting";
}

export interface QueuedRequest {
  entryId: string;
  clientRequestId: string;
  body: RequestBody;
  status: OutboxStatus;
  message: string | null;
}

export function queuedRequest(entry: OutboxEntry): QueuedRequest | null {
  const op = entry.operation;
  if (op.kind !== "api.call" || op.tag !== REQUEST_TAG) return null;
  const body = op.body as Partial<RequestBody>;
  if (typeof body.clientRequestId !== "string" || !Array.isArray(body.items)) return null;
  return { entryId: entry.id, clientRequestId: body.clientRequestId, body: body as RequestBody, status: entry.status, message: entry.message };
}

export function findQueuedRequest(entries: readonly OutboxEntry[], clientRequestId: string): QueuedRequest | null {
  for (const e of entries) {
    const q = queuedRequest(e);
    if (q && q.clientRequestId === clientRequestId) return q;
  }
  return null;
}

export type MineItem =
  | { kind: "server"; key: string; date: string; request: RequestListItem }
  | { kind: "queued"; key: string; date: string; queued: QueuedRequest }
  | { kind: "draft"; key: string; date: string; draft: RequestDraft };

/**
 * The operator's own requests: those on AKA LOZI, those waiting on the phone, and the draft being
 * prepared. A waiting request that AKA LOZI already has (just accepted) is not shown twice.
 */
export function buildMine(server: readonly RequestListItem[], entries: readonly OutboxEntry[], draft: RequestDraft | null): MineItem[] {
  const known = new Set(server.map((s) => s.clientRequestId));
  const items: MineItem[] = server.map((r) => ({ kind: "server", key: r.id, date: r.requestDate, request: r }));
  const seen = new Set<string>();
  for (const entry of entries) {
    const q = queuedRequest(entry);
    if (!q || known.has(q.clientRequestId) || seen.has(q.clientRequestId)) continue;
    seen.add(q.clientRequestId);
    items.push({ kind: "queued", key: `local-${q.clientRequestId}`, date: q.body.requestDate, queued: q });
  }
  if (draft && draft.items.length > 0 && !known.has(draft.clientRequestId) && !seen.has(draft.clientRequestId)) {
    items.push({ kind: "draft", key: "draft", date: draft.requestDate, draft });
  }
  return items.sort((a, b) => (a.date < b.date ? 1 : a.date > b.date ? -1 : 0));
}

export type MineFilter = "all" | "pending" | "approved" | "partially_approved" | "awaiting_fulfillment" | "rejected" | "fulfilled";

export function matchesMine(item: MineItem, filter: MineFilter): boolean {
  if (filter === "all") return true;
  // anything not yet on AKA LOZI is still waiting to be sent
  if (item.kind !== "server") return filter === "pending";
  if (filter === "awaiting_fulfillment") return item.request.stage === "awaiting_fulfillment";
  return item.request.status === filter;
}

// --------------------------------------------------------------- founder review

export interface ReviewOutcome {
  kind: "approved" | "partially_approved" | "invalid";
  problems: string[];
  lines: Array<{ requestItemId: string; approvedQuantity: string }>;
  /** What stays unapproved, per item id. */
  notApproved: Record<string, string>;
}

/** What the founder's approved quantities amount to, before anything is sent. */
export function reviewOutcome(items: readonly DetailItem[], approved: Record<string, string>, comment: string): ReviewOutcome {
  const problems: string[] = [];
  const lines: ReviewOutcome["lines"] = [];
  const notApproved: Record<string, string> = {};
  let total = BigInt(0);
  let partial = false;
  for (const item of items) {
    const requested = toMilli(item.requested) ?? BigInt(0);
    const text = approved[item.id] ?? item.requested;
    const q = toMilli(text);
    if (q === null) {
      problems.push(`${item.name}: enter a quantity (0 to ${item.requested}).`);
      continue;
    }
    if (q > requested) {
      problems.push(`${item.name}: you cannot approve more than ${item.requested} ${item.unit}.`);
      continue;
    }
    total += q;
    if (q < requested) partial = true;
    notApproved[item.id] = fmtMilli(requested - q);
    lines.push({ requestItemId: item.id, approvedQuantity: fmtMilli(q) });
  }
  if (problems.length === 0 && total === BigInt(0)) problems.push("Nothing is approved. Use Reject instead.");
  if (problems.length === 0 && partial && comment.trim().length < 3) problems.push("Say why part of the request is not approved.");
  return { kind: problems.length ? "invalid" : partial ? "partially_approved" : "approved", problems, lines, notApproved };
}

export interface FulfillCheck {
  problems: string[];
  lines: Array<{ requestItemId: string; quantity: string }>;
}

/** Checks the quantities a founder is about to issue against what is still approved. */
export function fulfillCheck(items: readonly DetailItem[], issue: Record<string, string>): FulfillCheck {
  const problems: string[] = [];
  const lines: FulfillCheck["lines"] = [];
  for (const item of items) {
    const text = (issue[item.id] ?? "").trim();
    if (!text) continue;
    const q = toMilli(text);
    const outstanding = toMilli(item.outstanding ?? "0") ?? BigInt(0);
    if (q === null || q <= BigInt(0)) {
      problems.push(`${item.name}: enter a quantity above zero.`);
    } else if (q > outstanding) {
      problems.push(`${item.name}: only ${item.outstanding} ${item.unit} is still approved to be issued.`);
    } else {
      lines.push({ requestItemId: item.id, quantity: fmtMilli(q) });
    }
  }
  if (problems.length === 0 && lines.length === 0) problems.push("Enter the quantity issued for at least one item.");
  return { problems, lines };
}

// --------------------------------------------------------------- small helpers

export function waitingLabel(since: string | null, now: number = Date.now()): string {
  if (!since) return "";
  const ms = now - new Date(since).getTime();
  if (!Number.isFinite(ms) || ms < 0) return "";
  const minutes = Math.floor(ms / 60000);
  if (minutes < 1) return "Just now";
  if (minutes < 60) return `${minutes} min`;
  const hours = Math.floor(minutes / 60);
  if (hours < 48) return `${hours} h`;
  return `${Math.floor(hours / 24)} days`;
}

export function summarizeItems(items: readonly ListLine[], max = 2): string {
  if (items.length === 0) return "";
  const shown = items.slice(0, max).map((i) => `${i.name} ${i.requested} ${i.unit}`);
  return items.length > max ? `${shown.join(", ")} +${items.length - max} more` : shown.join(", ");
}
