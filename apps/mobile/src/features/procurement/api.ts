import { ApiClientError } from "@/services/api-client";
import { connectivity } from "@/offline/connectivity";
import { outbox, type OutboxEntry, type OutboxOperation } from "@/offline/outbox";
import { syncNow } from "@/offline/SyncEngine";
import { newIdempotencyKey } from "@/features/expenses/validation";
import type { AuthorizedRequest } from "@/features/expenses/expenses-api";
import type { ProcurementCategory } from "@/features/procurement/model";

export function businessBase(businessId: string): string {
  return `/api/v1/businesses/${encodeURIComponent(businessId)}`;
}

export const procurementPaths = {
  suppliers: (b: string) => `${businessBase(b)}/suppliers`,
  supplier: (b: string, id: string) => `${businessBase(b)}/suppliers/${encodeURIComponent(id)}`,
  supplierHistory: (b: string, id: string) =>
    `${businessBase(b)}/suppliers/${encodeURIComponent(id)}/transactions`,
  orders: (b: string) => `${businessBase(b)}/purchase-orders`,
  order: (b: string, id: string) =>
    `${businessBase(b)}/purchase-orders/${encodeURIComponent(id)}`,
  orderApprovals: (b: string, id: string) =>
    `${businessBase(b)}/purchase-orders/${encodeURIComponent(id)}/approvals`,
  orderReceipts: (b: string, id: string) =>
    `${businessBase(b)}/purchase-orders/${encodeURIComponent(id)}/receipts`,
  ledgerAccounts: (b: string) => `${businessBase(b)}/chart-of-accounts`,
};

// ------------------------------------------------------------ exact decimals

const DEC = /^(\d+)(?:\.(\d+))?$/;

function toScaled(value: string, scale: number): bigint | null {
  const m = DEC.exec(value.trim());
  if (!m) return null;
  const [, whole = "0", frac = ""] = m;
  if (frac.length > scale) return null;
  return BigInt(whole) * BigInt(10) ** BigInt(scale) + BigInt(frac.padEnd(scale, "0") || "0");
}

function fromScaled(value: bigint, scale: number): string {
  const base = BigInt(10) ** BigInt(scale);
  const whole = value / base;
  const frac = (value % base).toString().padStart(scale, "0");
  return scale === 0 ? whole.toString() : `${whole.toString()}.${frac}`;
}

export const QUANTITY_PATTERN = /^\d{1,16}(?:\.\d{1,3})?$/;
export const PRICE_PATTERN = /^\d{1,16}(?:\.\d{1,2})?$/;

export function isPositiveQuantity(value: string): boolean {
  const scaled = QUANTITY_PATTERN.test(value) ? toScaled(value, 3) : null;
  return scaled !== null && scaled > BigInt(0);
}

/** quantity × unit price, rounded half-up to cents. Null when an input is invalid. */
export function lineEstimate(quantity: string, unitPrice: string): string | null {
  const q = QUANTITY_PATTERN.test(quantity) ? toScaled(quantity, 3) : null;
  const p = PRICE_PATTERN.test(unitPrice) ? toScaled(unitPrice, 2) : null;
  if (q === null || p === null) return null;
  const milliCents = q * p; // scale 5
  const cents = (milliCents + BigInt(500)) / BigInt(1000);
  return fromScaled(cents, 2);
}

export function sumAmounts(values: readonly string[]): string {
  let total = BigInt(0);
  for (const v of values) total += toScaled(v, 2) ?? BigInt(0);
  return fromScaled(total, 2);
}

/** ordered − received, never below zero (scale 3). */
export function remainingQuantity(ordered: string, received: string): string {
  const o = toScaled(ordered, 3) ?? BigInt(0);
  const r = toScaled(received, 3) ?? BigInt(0);
  return fromScaled(o > r ? o - r : BigInt(0), 3);
}

export function compareQuantity(a: string, b: string): number {
  const x = toScaled(a, 3) ?? BigInt(0);
  const y = toScaled(b, 3) ?? BigInt(0);
  return x === y ? 0 : x > y ? 1 : -1;
}

// ------------------------------------------------------------ purchase request form

export interface RequestLineDraft {
  key: string;
  description: string;
  category: ProcurementCategory;
  quantity: string;
  unit: string;
  unitPrice: string;
  ledgerAccountId: string | null;
}

export interface PurchaseRequestDraft {
  title: string;
  reason: string;
  requiredDate: string;
  notes: string;
  supplierId: string | null;
  supplierName: string | null;
  lines: RequestLineDraft[];
}

export type RequestErrors = Partial<
  Record<"title" | "reason" | "requiredDate" | "supplier" | "lines", string>
> & { lineErrors?: Record<string, string> };

const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;

export function validatePurchaseRequest(
  draft: PurchaseRequestDraft,
  today: string,
): RequestErrors {
  const errors: RequestErrors = {};
  if (!draft.title.trim()) errors.title = "Give the request a short title.";
  else if (draft.title.trim().length > 200) errors.title = "Keep the title under 200 characters.";
  if (!draft.reason.trim()) errors.reason = "Explain why this purchase is needed.";
  if (draft.requiredDate.trim()) {
    const d = draft.requiredDate.trim();
    if (!ISO_DATE.test(d) || Number.isNaN(new Date(`${d}T00:00:00Z`).getTime())) {
      errors.requiredDate = "Use the format YYYY-MM-DD.";
    } else if (d < today) {
      errors.requiredDate = "The required date can't be in the past.";
    }
  }
  if (draft.lines.length === 0) errors.lines = "Add at least one item.";
  const lineErrors: Record<string, string> = {};
  for (const line of draft.lines) {
    if (!line.description.trim()) lineErrors[line.key] = "Describe the item.";
    else if (!isPositiveQuantity(line.quantity.trim()))
      lineErrors[line.key] = "Enter a quantity above zero (up to 3 decimals).";
    else if (!line.unit.trim()) lineErrors[line.key] = "Enter a unit, e.g. kg or pcs.";
    else if (!PRICE_PATTERN.test(line.unitPrice.trim()) || lineEstimate(line.quantity.trim(), line.unitPrice.trim()) === "0.00")
      lineErrors[line.key] = "Enter an estimated unit price above zero.";
    else if (!line.ledgerAccountId) lineErrors[line.key] = "Choose where this is booked.";
  }
  if (Object.keys(lineErrors).length > 0) errors.lineErrors = lineErrors;
  return errors;
}

export function hasErrors(errors: RequestErrors): boolean {
  return Object.keys(errors).some((k) =>
    k === "lineErrors" ? Object.keys(errors.lineErrors ?? {}).length > 0 : true,
  );
}

/**
 * The backend's purchase order has one notes field, so the title, reason and
 * extra notes are kept together in it (clearly labelled).
 */
export function composeNotes(draft: PurchaseRequestDraft): string {
  const parts = [`Title: ${draft.title.trim()}`, `Reason: ${draft.reason.trim()}`];
  if (draft.notes.trim()) parts.push(`Notes: ${draft.notes.trim()}`);
  return parts.join("\n").slice(0, 4000);
}

/** Reads the title/reason/notes back out of a purchase order's notes. */
export function splitNotes(notes: string | null): {
  title: string | null;
  reason: string | null;
  notes: string | null;
} {
  if (!notes) return { title: null, reason: null, notes: null };
  const title = /^Title: (.*)$/m.exec(notes)?.[1] ?? null;
  const reason = /(?:^|\n)Reason: ([\s\S]*?)(?:\nNotes: |$)/.exec(notes)?.[1] ?? null;
  const extra = /\nNotes: ([\s\S]*)$/.exec(notes)?.[1] ?? null;
  if (!title && !reason) return { title: null, reason: null, notes };
  return { title, reason, notes: extra };
}

export function purchaseOrderBody(draft: PurchaseRequestDraft, orderDate: string) {
  return {
    supplierId: draft.supplierId,
    orderDate,
    expectedDate: draft.requiredDate.trim() || null,
    notes: composeNotes(draft),
    items: draft.lines.map((line) => ({
      category: line.category,
      ledgerAccountId: line.ledgerAccountId,
      description: line.description.trim(),
      quantity: line.quantity.trim(),
      unit: line.unit.trim(),
      unitPrice: line.unitPrice.trim(),
    })),
  };
}

// ------------------------------------------------------------ send now, or keep for later

export type SendOutcome<T> = { kind: "sent"; payload: T } | { kind: "queued"; entry: OutboxEntry };

/**
 * Sends a safe-to-repeat call right away when AKA LOZI can be reached;
 * otherwise (or if the connection drops mid-way) keeps it in the outbox, where
 * it is retried with the same Idempotency-Key. A queued call has NOT happened
 * yet and screens must say so.
 */
export async function sendOrQueue<T = unknown>(
  request: AuthorizedRequest,
  call: Omit<Extract<OutboxOperation, { kind: "api.call" }>, "kind">,
  display: { title: string; subtitle: string },
): Promise<SendOutcome<T>> {
  const queue = (): SendOutcome<T> => {
    const entry = outbox.enqueue({ ...display, operation: { kind: "api.call", ...call } });
    void syncNow();
    return { kind: "queued", entry };
  };
  if (!connectivity.get().online) return queue();
  try {
    const payload = await request<T>(call.path, {
      method: call.method,
      body: call.body,
      headers: call.idempotencyKey ? { "Idempotency-Key": call.idempotencyKey } : undefined,
    });
    return { kind: "sent", payload };
  } catch (error) {
    if (error instanceof ApiClientError && error.isConnectivityError) return queue();
    throw error;
  }
}

export { newIdempotencyKey };

/** Plain-language message for a procurement call that AKA LOZI refused. */
export function describeProcurementError(error: unknown): string {
  if (error instanceof ApiClientError) {
    if (error.isConnectivityError) {
      return "You're offline or AKA LOZI can't be reached. Check your connection and try again.";
    }
    if (error.status === 403) return "Your role doesn't allow this action.";
    if (error.status !== null && error.status >= 500) {
      return "AKA LOZI had a problem. Please try again shortly.";
    }
    if (error.status === 400) return "Some details are not valid. Check the form and try again.";
    return error.message.replace(/^(Conflict|Forbidden|Not found):\s*/i, "");
  }
  return "Something went wrong. Please try again.";
}
