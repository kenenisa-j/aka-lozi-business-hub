import type { OutboxEntry, OutboxStatus } from "@/offline/outbox";
import { SALE_TAG } from "@/features/sales/sale-model";

/** Pure logic for daily closings and cash handovers on the phone. Money is text with two decimals. */

export const CLOSING_TAG = "closing.submit";
export const HANDOVER_TAG = "handover.submit";

type Rec = Record<string, unknown>;
const rec = (v: unknown): Rec | null => (typeof v === "object" && v !== null && !Array.isArray(v) ? (v as Rec) : null);
const str = (v: unknown): string | null => (typeof v === "string" ? v : null);
const strOr = (v: unknown, d = ""): string => (typeof v === "string" ? v : d);
const num = (v: unknown): number => (typeof v === "number" && Number.isFinite(v) ? v : 0);
const list = (v: unknown): Rec[] => (Array.isArray(v) ? v.flatMap((x) => (rec(x) ? [rec(x) as Rec] : [])) : []);

function invalid(): Error {
  const e = new Error("AKA LOZI sent an unexpected response.");
  e.name = "InvalidPayloadError";
  return e;
}

// -------------------------------------------------------------------- money

export function toCents(value: string): bigint | null {
  const m = /^(\d{1,12})(?:\.(\d{1,2}))?$/.exec(value.trim());
  if (!m) return null;
  return BigInt(m[1] as string) * BigInt(100) + BigInt((m[2] ?? "").padEnd(2, "0") || "0");
}

export function fmtCents(cents: bigint): string {
  const neg = cents < BigInt(0);
  const abs = neg ? -cents : cents;
  return `${neg ? "-" : ""}${(abs / BigInt(100)).toString()}.${(abs % BigInt(100)).toString().padStart(2, "0")}`;
}

/** A signed amount in text, as AKA LOZI sends it. */
export function signedCents(value: string | null | undefined): bigint {
  const t = (value ?? "0").trim();
  const neg = t.startsWith("-");
  const c = toCents(neg ? t.slice(1) : t) ?? BigInt(0);
  return neg ? -c : c;
}

export type CashOutcome = "balanced" | "shortage" | "overage";

/** Counted cash against expected cash. Difference = counted - expected. */
export function reconcile(expected: string, counted: string): { difference: string; outcome: CashOutcome } | null {
  const c = toCents(counted);
  if (c === null) return null;
  const diff = c - signedCents(expected);
  return { difference: fmtCents(diff), outcome: diff === BigInt(0) ? "balanced" : diff < BigInt(0) ? "shortage" : "overage" };
}

export const OUTCOME_LABELS: Record<string, string> = { balanced: "Balanced", shortage: "Cash is short", overage: "Cash is over" };
export const PAYMENT_LABELS: Record<string, string> = { cash: "Cash", bank_transfer: "Bank transfer", mobile_money: "Mobile money" };

// ------------------------------------------------------------------ closings

export interface DayFiguresView {
  salesCount: number;
  totalSales: string;
  cashSales: string;
  transferSales: string;
  mobileSales: string;
  voidedCount: number;
  voidedTotal: string;
  expectedCash: string;
}

export interface DaySaleView {
  id: string;
  saleRef: string;
  paymentMethod: string;
  amount: string;
  status: string;
  soldAt: string;
}

const parseSale = (r: Rec): DaySaleView => ({
  id: strOr(r.id), saleRef: strOr(r.saleRef), paymentMethod: strOr(r.paymentMethod), amount: strOr(r.amount, "0.00"), status: strOr(r.status), soldAt: strOr(r.soldAt),
});

export interface ClosingView {
  id: string;
  closingRef: string;
  clientClosingId: string;
  operatorUserId: string;
  operatorName: string;
  businessDate: string;
  status: string;
  version: number;
  flagged: boolean;
  submitted: (DayFiguresView & Rec) | null;
  countedCash: string | null;
  cashDifference: string | null;
  outcome: CashOutcome | null;
  explanation: string | null;
  notes: string | null;
  submittedAt: string | null;
  review: { byName: string; at: string; comment: string | null } | null;
  adjustment: { amount: string; at: string } | null;
  sales: DaySaleView[];
  changes: { changed: boolean; lateSales: DaySaleView[]; voidedSince: DaySaleView[] } | null;
  events: Array<{ id: string; action: string; createdAt: string; actorName: string; comment: string | null }>;
}

export function parseClosing(r: Rec | null): ClosingView | null {
  if (!r || !str(r.id)) return null;
  const sub = rec(r.submitted);
  const rev = rec(r.review);
  const adj = rec(r.adjustment);
  const ch = rec(r.changesSinceSubmission);
  return {
    id: strOr(r.id), closingRef: strOr(r.closingRef), clientClosingId: strOr(r.clientClosingId), operatorUserId: strOr(r.operatorUserId),
    operatorName: strOr(r.operatorName), businessDate: strOr(r.businessDate), status: strOr(r.status, "draft"), version: num(r.version), flagged: r.flagged === true,
    submitted: sub ? (sub as DayFiguresView & Rec) : null,
    countedCash: str(r.countedCash), cashDifference: str(r.cashDifference), outcome: (str(r.outcome) as CashOutcome | null),
    explanation: str(r.explanation), notes: str(r.notes), submittedAt: str(r.submittedAt),
    review: rev ? { byName: strOr(rev.byName), at: strOr(rev.at), comment: str(rev.comment) } : null,
    adjustment: adj ? { amount: strOr(adj.amount), at: strOr(adj.at) } : null,
    sales: list(r.sales).map(parseSale),
    changes: ch ? { changed: ch.changed === true, lateSales: list(ch.lateSales).map(parseSale), voidedSince: list(ch.voidedSince).map(parseSale) } : null,
    events: list(r.events).map((e) => ({ id: strOr(e.id), action: strOr(e.action), createdAt: strOr(e.createdAt), actorName: strOr(e.actorName), comment: str(e.comment) })),
  };
}

export interface DayPreview {
  date: string;
  figures: DayFiguresView;
  sales: DaySaleView[];
  closing: ClosingView | null;
}

export function parseDayPreview(payload: unknown): DayPreview {
  const r = rec(payload);
  const f = rec(r?.figures);
  if (!r || !f) throw invalid();
  return {
    date: strOr(r.date),
    figures: {
      salesCount: num(f.salesCount), totalSales: strOr(f.totalSales, "0.00"), cashSales: strOr(f.cashSales, "0.00"), transferSales: strOr(f.transferSales, "0.00"),
      mobileSales: strOr(f.mobileSales, "0.00"), voidedCount: num(f.voidedCount), voidedTotal: strOr(f.voidedTotal, "0.00"), expectedCash: strOr(f.expectedCash, "0.00"),
    },
    sales: list(r.sales).map(parseSale),
    closing: parseClosing(rec(r.closing)),
  };
}

export function parseClosingDetail(payload: unknown): ClosingView {
  const c = parseClosing(rec(rec(payload)?.closing));
  if (!c) throw invalid();
  return c;
}

export interface ClosingRow {
  id: string;
  closingRef: string;
  operatorName: string;
  businessDate: string;
  status: string;
  totalSales: string | null;
  expectedCash: string | null;
  countedCash: string | null;
  cashDifference: string | null;
  outcome: CashOutcome | null;
  flagged: boolean;
  submittedAt: string | null;
}

export function parseClosingList(payload: unknown): ClosingRow[] {
  const root = rec(payload);
  if (!root || !Array.isArray(root.closings)) throw invalid();
  return list(root.closings).map((r) => ({
    id: strOr(r.id), closingRef: strOr(r.closingRef), operatorName: strOr(r.operatorName), businessDate: strOr(r.businessDate), status: strOr(r.status),
    totalSales: str(r.totalSales), expectedCash: str(r.expectedCash), countedCash: str(r.countedCash), cashDifference: str(r.cashDifference),
    outcome: str(r.outcome) as CashOutcome | null, flagged: r.flagged === true, submittedAt: str(r.submittedAt),
  }));
}

export interface ClosingOverview {
  date: string;
  awaitingReview: number;
  operators: Array<{ operatorId: string; operatorName: string; closingId: string | null; status: string; totalSales: string; cashDifference: string | null }>;
}

export function parseOverview(payload: unknown): ClosingOverview {
  const r = rec(payload);
  if (!r || !Array.isArray(r.operators)) throw invalid();
  return {
    date: strOr(r.date), awaitingReview: num(r.awaitingReview),
    operators: list(r.operators).map((o) => ({
      operatorId: strOr(o.operatorId), operatorName: strOr(o.operatorName), closingId: str(o.closingId), status: strOr(o.status, "not_started"),
      totalSales: strOr(o.totalSales, "0.00"), cashDifference: str(o.cashDifference),
    })),
  };
}

export const CLOSING_STATUS_LABELS: Record<string, string> = {
  not_started: "Not started", draft: "Draft", submitted: "Submitted", under_review: "Under review", accepted: "Accepted",
  needs_correction: "Needs correction", reopened: "Reopened",
};

export interface ClosingDraft {
  clientClosingId: string;
  businessDate: string;
  countedCash: string;
  explanation: string;
  notes: string;
}

export function emptyClosingDraft(clientClosingId: string, businessDate: string): ClosingDraft {
  return { clientClosingId, businessDate, countedCash: "", explanation: "", notes: "" };
}

export function closingProblems(draft: ClosingDraft, expected: string): string[] {
  const out: string[] = [];
  const counted = toCents(draft.countedCash);
  if (counted === null) out.push("Enter the cash you counted, in ETB.");
  else {
    const r = reconcile(expected, draft.countedCash);
    if (r && r.outcome !== "balanced" && draft.explanation.trim().length < 3) {
      out.push(`The cash is ${r.outcome === "shortage" ? "short" : "over"} by ${fmtCents(signedCents(r.difference) < BigInt(0) ? -signedCents(r.difference) : signedCents(r.difference))} ETB. Explain why.`);
    }
  }
  return out;
}

export interface ClosingBody extends Record<string, unknown> {
  clientClosingId: string;
  businessDate: string;
  countedCash: string;
  explanation: string | null;
  notes: string | null;
  submit: boolean;
}

export function buildClosingBody(draft: ClosingDraft, submit: boolean): ClosingBody {
  return {
    clientClosingId: draft.clientClosingId,
    businessDate: draft.businessDate,
    countedCash: fmtCents(toCents(draft.countedCash) ?? BigInt(0)),
    explanation: draft.explanation.trim() || null,
    notes: draft.notes.trim() || null,
    submit,
  };
}

export function buildClosingCall(businessId: string, body: ClosingBody) {
  return {
    call: {
      businessId, method: "POST" as const, path: `/api/v1/businesses/${encodeURIComponent(businessId)}/closings`, body,
      idempotencyKey: body.clientClosingId, tag: CLOSING_TAG, refId: body.clientClosingId,
    },
    display: { title: `Daily closing ${body.businessDate}`, subtitle: `Cash counted ${body.countedCash} ETB` },
  };
}

// ----------------------------------------------------------------- handovers

export interface HandoverView {
  id: string;
  handoverRef: string;
  clientHandoverId: string;
  operatorUserId: string;
  operatorName: string;
  receivingFounderId: string;
  receivingFounderName: string;
  declaredAmount: string;
  receivedAmount: string | null;
  difference: string | null;
  unconfirmedAmount: string;
  handoverAt: string;
  businessDate: string | null;
  notes: string | null;
  status: string;
  submittedAt: string | null;
  confirmedAt: string | null;
  confirmationNote: string | null;
  disputeReason: string | null;
  cancelReason: string | null;
  events: Array<{ id: string; action: string; createdAt: string; actorName: string; comment: string | null }>;
}

function parseHandover(r: Rec): HandoverView {
  return {
    id: strOr(r.id), handoverRef: strOr(r.handoverRef), clientHandoverId: strOr(r.clientHandoverId), operatorUserId: strOr(r.operatorUserId),
    operatorName: strOr(r.operatorName), receivingFounderId: strOr(r.receivingFounderId), receivingFounderName: strOr(r.receivingFounderName),
    declaredAmount: strOr(r.declaredAmount, "0.00"), receivedAmount: str(r.receivedAmount), difference: str(r.difference), unconfirmedAmount: strOr(r.unconfirmedAmount, "0.00"),
    handoverAt: strOr(r.handoverAt), businessDate: str(r.businessDate), notes: str(r.notes), status: strOr(r.status), submittedAt: str(r.submittedAt),
    confirmedAt: str(r.confirmedAt), confirmationNote: str(r.confirmationNote), disputeReason: str(r.disputeReason), cancelReason: str(r.cancelReason),
    events: list(r.events).map((e) => ({ id: strOr(e.id), action: strOr(e.action), createdAt: strOr(e.createdAt), actorName: strOr(e.actorName), comment: str(e.comment) })),
  };
}

export function parseHandoverDetail(payload: unknown): HandoverView {
  const h = rec(rec(payload)?.handover);
  if (!h || !str(h.id)) throw invalid();
  return parseHandover(h);
}

export function parseHandoverList(payload: unknown): HandoverView[] {
  const root = rec(payload);
  if (!root || !Array.isArray(root.handovers)) throw invalid();
  return list(root.handovers).map(parseHandover);
}

export interface BalanceView {
  operatorId: string;
  operatorName: string;
  cashCollected: string;
  confirmedReceived: string;
  pendingConfirmation: string;
  disputed: string;
  adjustments: string;
  outstanding: string;
  availableToHandOver: string;
  unresolvedShortfall: string;
}

const parseBalance = (b: Rec): BalanceView => ({
  operatorId: strOr(b.operatorId), operatorName: strOr(b.operatorName), cashCollected: strOr(b.cashCollected, "0.00"), confirmedReceived: strOr(b.confirmedReceived, "0.00"),
  pendingConfirmation: strOr(b.pendingConfirmation, "0.00"), disputed: strOr(b.disputed, "0.00"), adjustments: strOr(b.adjustments, "0.00"),
  outstanding: strOr(b.outstanding, "0.00"), availableToHandOver: strOr(b.availableToHandOver, "0.00"), unresolvedShortfall: strOr(b.unresolvedShortfall, "0.00"),
});

export function parseBalances(payload: unknown): { scope: string; balances: BalanceView[] } {
  const r = rec(payload);
  if (!r || !Array.isArray(r.balances)) throw invalid();
  return { scope: strOr(r.scope, "mine"), balances: list(r.balances).map(parseBalance) };
}

export interface CashSummary {
  scope: string;
  date: string;
  collectedToday: string;
  declaredToday: string;
  confirmedToday: string;
  awaitingConfirmation: string;
  outstanding: string;
  pendingCount: number;
  discrepancyCount: number;
  balances: BalanceView[];
  recent: HandoverView[];
}

export function parseCashSummary(payload: unknown): CashSummary {
  const r = rec(payload);
  if (!r) throw invalid();
  return {
    scope: strOr(r.scope, "mine"), date: strOr(r.date), collectedToday: strOr(r.collectedToday, "0.00"), declaredToday: strOr(r.declaredToday, "0.00"),
    confirmedToday: strOr(r.confirmedToday, "0.00"), awaitingConfirmation: strOr(r.awaitingConfirmation, "0.00"), outstanding: strOr(r.outstanding, "0.00"),
    pendingCount: num(r.pendingCount), discrepancyCount: num(r.discrepancyCount), balances: list(r.balances).map(parseBalance), recent: list(r.recent).map(parseHandover),
  };
}

export function parseFounders(payload: unknown): Array<{ id: string; name: string }> {
  const r = rec(payload);
  if (!r || !Array.isArray(r.founders)) throw invalid();
  return list(r.founders).map((f) => ({ id: strOr(f.id), name: strOr(f.name) }));
}

export interface CashReport {
  from: string;
  to: string;
  cashCollected: string;
  declared: string;
  confirmedReceived: string;
  pendingConfirmation: string;
  disputed: string;
  shortages: string;
  overages: string;
  outstandingNow: string;
  byOperator: Array<{ name: string; declared: string; confirmed: string }>;
  byFounder: Array<{ name: string; declared: string; confirmed: string }>;
}

export function parseCashReport(payload: unknown): CashReport {
  const r = rec(payload);
  if (!r) throw invalid();
  const rows = (v: unknown) => list(v).map((x) => ({ name: strOr(x.name), declared: strOr(x.declared, "0.00"), confirmed: strOr(x.confirmed, "0.00") }));
  return {
    from: strOr(r.from), to: strOr(r.to), cashCollected: strOr(r.cashCollected, "0.00"), declared: strOr(r.declared, "0.00"), confirmedReceived: strOr(r.confirmedReceived, "0.00"),
    pendingConfirmation: strOr(r.pendingConfirmation, "0.00"), disputed: strOr(r.disputed, "0.00"), shortages: strOr(r.shortages, "0.00"), overages: strOr(r.overages, "0.00"),
    outstandingNow: strOr(r.outstandingNow, "0.00"), byOperator: rows(r.byOperator), byFounder: rows(r.byFounder),
  };
}

export const HANDOVER_STATUS_LABELS: Record<string, string> = {
  draft: "Draft", submitted: "Waiting for confirmation", confirmed: "Confirmed", partially_confirmed: "Partly confirmed", disputed: "Disputed", cancelled: "Cancelled",
};

export interface HandoverDraft {
  clientHandoverId: string;
  receivingFounderId: string;
  receivingFounderName: string;
  amount: string;
  handoverAt: string;
  notes: string;
}

export function emptyHandoverDraft(clientHandoverId: string, handoverAt: string): HandoverDraft {
  return { clientHandoverId, receivingFounderId: "", receivingFounderName: "", amount: "", handoverAt, notes: "" };
}

/** The amount must be above zero and, when AKA LOZI's balance is known, not more than what can still be handed over. */
export function handoverProblems(draft: HandoverDraft, available: string | null): string[] {
  const out: string[] = [];
  const c = toCents(draft.amount);
  if (c === null || c <= BigInt(0)) out.push("Enter the amount you are handing over, above zero.");
  else if (available !== null && c > signedCents(available)) out.push(`You can hand over at most ${available} ETB right now.`);
  if (!draft.receivingFounderId) out.push("Choose the founder who is receiving the cash.");
  return out;
}

export interface HandoverBody extends Record<string, unknown> {
  clientHandoverId: string;
  receivingFounderId: string;
  amount: string;
  handoverAt: string;
  notes: string | null;
  submit: boolean;
}

export function buildHandoverBody(draft: HandoverDraft, submit: boolean): HandoverBody {
  return {
    clientHandoverId: draft.clientHandoverId,
    receivingFounderId: draft.receivingFounderId,
    amount: fmtCents(toCents(draft.amount) ?? BigInt(0)),
    handoverAt: draft.handoverAt,
    notes: draft.notes.trim() || null,
    submit,
  };
}

export function buildHandoverCall(businessId: string, body: HandoverBody) {
  return {
    call: {
      businessId, method: "POST" as const, path: `/api/v1/businesses/${encodeURIComponent(businessId)}/cash-handovers`, body,
      idempotencyKey: body.clientHandoverId, tag: HANDOVER_TAG, refId: body.clientHandoverId,
    },
    display: { title: `Cash handover ${body.amount} ETB`, subtitle: "Waiting to be confirmed by a founder" },
  };
}

// ---------------------------------------------------- waiting on the phone

export type SyncState = "waiting" | "needs_attention" | "not_sent";
export const SYNC_LABELS: Record<SyncState, string> = { waiting: "Waiting to sync", needs_attention: "Needs attention", not_sent: "Not sent" };
export const syncStateOf = (s: OutboxStatus): SyncState => (s === "conflict" ? "needs_attention" : s === "failed" ? "not_sent" : "waiting");

export function queuedByTag<B>(entries: readonly OutboxEntry[], tag: string, idKey: string): Array<{ entryId: string; id: string; body: B; status: OutboxStatus; message: string | null }> {
  return entries.flatMap((e) => {
    const op = e.operation;
    if (op.kind !== "api.call" || op.tag !== tag) return [];
    const body = op.body as Record<string, unknown>;
    return typeof body[idKey] === "string" ? [{ entryId: e.id, id: body[idKey] as string, body: body as B, status: e.status, message: e.message }] : [];
  });
}

export const queuedClosings = (entries: readonly OutboxEntry[]) => queuedByTag<ClosingBody>(entries, CLOSING_TAG, "clientClosingId");
export const queuedHandovers = (entries: readonly OutboxEntry[]) => queuedByTag<HandoverBody>(entries, HANDOVER_TAG, "clientHandoverId");

/** Sales recorded on this phone that AKA LOZI does not have yet. A closing sent now would leave them out. */
export function unsentSaleCount(entries: readonly OutboxEntry[]): number {
  return entries.filter((e) => e.operation.kind === "api.call" && e.operation.tag === SALE_TAG).length;
}
