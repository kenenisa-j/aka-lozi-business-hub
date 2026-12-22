import type { OutboxEntry, OutboxStatus } from "@/offline/outbox";
import type { SellableProduct } from "@/features/sales/model";

/**
 * Pure rules for recording sales on the phone: the cart, totals, what has and
 * has not been confirmed by AKA LOZI, and how the operator's history is put
 * together from confirmed sales and sales still waiting on this phone.
 * Money is handled in whole cents (bigint), never floating point.
 */

export const SALE_TAG = "sale.record";

export type PaymentMethod = "cash" | "bank_transfer" | "mobile_money";

export const PAYMENT_METHODS: ReadonlyArray<{ value: PaymentMethod; label: string; hint: string }> = [
  { value: "cash", label: "Cash", hint: "You keep the money until you hand it over." },
  { value: "bank_transfer", label: "Bank Transfer", hint: "Paid into the business bank account." },
  { value: "mobile_money", label: "Mobile Money", hint: "Paid to the business mobile money." },
];

export function paymentLabel(method: string): string {
  return PAYMENT_METHODS.find((m) => m.value === method)?.label ?? "Other";
}

// ------------------------------------------------------------------ numbers

function toCents(value: string): bigint | null {
  const m = /^(\d{1,12})(?:\.(\d{1,2}))?$/.exec(value.trim());
  if (!m) return null;
  return BigInt(m[1] as string) * BigInt(100) + BigInt((m[2] ?? "").padEnd(2, "0") || "0");
}

export function formatCents(cents: bigint): string {
  const whole = cents / BigInt(100);
  const frac = (cents % BigInt(100)).toString().padStart(2, "0");
  return `${whole.toString()}.${frac}`;
}

/** Whole jars only on the phone; the server also accepts fractions. */
export function parseJars(value: string): number | null {
  if (!/^\d{1,5}$/.test(value.trim())) return null;
  const n = Number(value);
  return n >= 1 ? n : null;
}

/** Stock text such as "12.000" -> whole jars available (fractions are ignored). */
export function wholeStock(stock: string): number {
  const n = Math.floor(Number(stock));
  return Number.isFinite(n) && n > 0 ? n : 0;
}

// --------------------------------------------------------------------- cart

export interface CartLine {
  productId: string;
  quantity: number;
}

export function lineAmountCents(product: Pick<SellableProduct, "price">, quantity: number): bigint | null {
  const price = product.price ? toCents(product.price) : null;
  if (price === null || !Number.isInteger(quantity) || quantity < 1) return null;
  return price * BigInt(quantity);
}

export function cartTotal(cart: readonly CartLine[], products: readonly SellableProduct[]): string {
  let total = BigInt(0);
  for (const line of cart) {
    const product = products.find((p) => p.id === line.productId);
    const cents = product ? lineAmountCents(product, line.quantity) : null;
    if (cents !== null) total += cents;
  }
  return formatCents(total);
}

export function setCartQuantity(cart: readonly CartLine[], productId: string, quantity: number): CartLine[] {
  if (quantity <= 0) return cart.filter((l) => l.productId !== productId);
  const exists = cart.some((l) => l.productId === productId);
  return exists
    ? cart.map((l) => (l.productId === productId ? { ...l, quantity } : l))
    : [...cart, { productId, quantity }];
}

/** Jars of a product already promised in sales that are still waiting on this phone. */
export function reservedOnPhone(entries: readonly OutboxEntry[], productId: string): number {
  let total = 0;
  for (const entry of entries) {
    if (entry.status !== "pending" && entry.status !== "syncing") continue;
    const sale = queuedSale(entry);
    if (!sale) continue;
    for (const line of sale.lines) if (line.productId === productId) total += line.quantity;
  }
  return total;
}

export function availableToSell(
  product: Pick<SellableProduct, "id" | "stockOnHand">,
  entries: readonly OutboxEntry[],
): number {
  return Math.max(0, wholeStock(product.stockOnHand) - reservedOnPhone(entries, product.id));
}

export interface CartIssue {
  productId: string | null;
  message: string;
}

/**
 * Problems that stop a sale from being confirmed. Stock is a warning only when the
 * phone is offline, because the stock shown may be old: the server decides.
 */
export function cartIssues(
  cart: readonly CartLine[],
  products: readonly SellableProduct[],
  entries: readonly OutboxEntry[],
  online: boolean,
): CartIssue[] {
  const issues: CartIssue[] = [];
  if (cart.length === 0) issues.push({ productId: null, message: "Add at least one product." });
  for (const line of cart) {
    const product = products.find((p) => p.id === line.productId);
    if (!product || !product.isActive) {
      issues.push({ productId: line.productId, message: "This product is no longer for sale." });
      continue;
    }
    if (!product.price) {
      issues.push({ productId: product.id, message: `${product.name} ${product.sizeLabel} has no price yet.` });
      continue;
    }
    if (!Number.isInteger(line.quantity) || line.quantity < 1) {
      issues.push({ productId: product.id, message: "Enter a quantity of at least 1." });
      continue;
    }
    if (online) {
      const left = availableToSell(product, entries);
      if (line.quantity > left) {
        issues.push({
          productId: product.id,
          message:
            left === 0
              ? `${product.name} ${product.sizeLabel} is out of stock.`
              : `Only ${left} of ${product.name} ${product.sizeLabel} left in stock.`,
        });
      }
    }
  }
  return issues;
}

// ------------------------------------------------------------- the request

export interface SaleBody extends Record<string, unknown> {
  clientSaleId: string;
  paymentMethod: PaymentMethod;
  soldAt: string;
  lines: Array<{ productId: string; quantity: string; unitPrice: string }>;
}

export function buildSaleBody(input: {
  clientSaleId: string;
  paymentMethod: PaymentMethod;
  soldAt: Date;
  cart: readonly CartLine[];
  products: readonly SellableProduct[];
}): SaleBody {
  return {
    clientSaleId: input.clientSaleId,
    paymentMethod: input.paymentMethod,
    soldAt: input.soldAt.toISOString(),
    lines: input.cart.flatMap((line) => {
      const product = input.products.find((p) => p.id === line.productId);
      // The price shown to the operator is the price sent: it is never changed silently.
      return product && product.price
        ? [{ productId: line.productId, quantity: String(line.quantity), unitPrice: product.price }]
        : [];
    }),
  };
}

/** The saved-for-later call for a sale. The same clientSaleId is the duplicate guard on the server. */
export function buildSaleCall(businessId: string, body: SaleBody, itemCount: number, total: string) {
  return {
    call: {
      businessId,
      method: "POST" as const,
      path: `/api/v1/businesses/${encodeURIComponent(businessId)}/sales`,
      body,
      idempotencyKey: body.clientSaleId,
      tag: SALE_TAG,
      refId: body.clientSaleId,
    },
    display: {
      title: `Sale of ${itemCount} ${itemCount === 1 ? "item" : "items"}`,
      subtitle: `ETB ${total} · ${paymentLabel(body.paymentMethod)}`,
    },
  };
}

// ------------------------------------------------------- server's answer

export interface SaleLineView {
  productId: string;
  productName: string;
  sizeLabel: string;
  quantity: number;
  unitPrice: string;
  lineTotal: string;
}

export interface ConfirmedSale {
  id: string;
  saleRef: string;
  clientSaleId: string;
  paymentMethod: string;
  totalAmount: string;
  status: "confirmed" | "voided";
  soldAt: string;
  recordedAt: string;
  voidReason: string | null;
  lines: SaleLineView[];
}

type Rec = Record<string, unknown>;
const rec = (v: unknown): Rec | null => (typeof v === "object" && v !== null ? (v as Rec) : null);
const str = (v: unknown): string | null => (typeof v === "string" ? v : null);

function invalid(): Error {
  const error = new Error("AKA LOZI sent an unexpected sales response.");
  error.name = "InvalidPayloadError";
  return error;
}

function parseSale(row: Rec): ConfirmedSale | null {
  const id = str(row.id);
  const clientSaleId = str(row.clientSaleId);
  const total = str(row.totalAmount);
  const soldAt = str(row.soldAt);
  if (!id || !clientSaleId || !total || !soldAt) return null;
  const lines = Array.isArray(row.lines) ? row.lines : [];
  return {
    id,
    saleRef: str(row.saleRef) ?? "Sale",
    clientSaleId,
    paymentMethod: str(row.paymentMethod) ?? "cash",
    totalAmount: total,
    status: row.status === "voided" ? "voided" : "confirmed",
    soldAt,
    recordedAt: str(row.recordedAt) ?? soldAt,
    voidReason: str(row.voidReason),
    lines: lines.flatMap((l) => {
      const r = rec(l);
      const productId = r ? str(r.productId) : null;
      if (!r || !productId) return [];
      return [
        {
          productId,
          productName: str(r.productName) ?? "Product",
          sizeLabel: str(r.sizeLabel) ?? "",
          quantity: Math.round(Number(str(r.quantity) ?? "0")),
          unitPrice: str(r.unitPrice) ?? "0.00",
          lineTotal: str(r.lineTotal) ?? "0.00",
        },
      ];
    }),
  };
}

export function parseSales(payload: unknown): ConfirmedSale[] {
  const root = rec(payload);
  if (!root || !Array.isArray(root.sales)) throw invalid();
  return root.sales.flatMap((s) => {
    const r = rec(s);
    const sale = r ? parseSale(r) : null;
    return sale ? [sale] : [];
  });
}

export function parseSaleDetail(payload: unknown): ConfirmedSale {
  const root = rec(payload);
  const sale = root && rec(root.sale) ? parseSale(rec(root.sale) as Rec) : null;
  if (!sale) throw invalid();
  return sale;
}

export interface TodaySummary {
  date: string;
  salesCount: number;
  totalAmount: string;
  byPaymentMethod: Array<{ paymentMethod: string; salesCount: number; totalAmount: string }>;
}

export function parseTodaySummary(payload: unknown): TodaySummary {
  const root = rec(payload);
  const date = root ? str(root.date) : null;
  const total = root ? str(root.totalAmount) : null;
  if (!root || !date || !total) throw invalid();
  const methods = Array.isArray(root.byPaymentMethod) ? root.byPaymentMethod : [];
  return {
    date,
    salesCount: typeof root.salesCount === "number" ? root.salesCount : 0,
    totalAmount: total,
    byPaymentMethod: methods.flatMap((m) => {
      const r = rec(m);
      const pm = r ? str(r.paymentMethod) : null;
      if (!r || !pm) return [];
      return [
        {
          paymentMethod: pm,
          salesCount: typeof r.salesCount === "number" ? r.salesCount : 0,
          totalAmount: str(r.totalAmount) ?? "0.00",
        },
      ];
    }),
  };
}

// ------------------------------------------------- sales waiting on the phone

export interface QueuedSale {
  entryId: string;
  clientSaleId: string;
  paymentMethod: string;
  soldAt: string;
  lines: Array<{ productId: string; quantity: number; unitPrice: string }>;
  totalAmount: string;
  status: OutboxStatus;
  message: string | null;
}

export function queuedSale(entry: OutboxEntry): QueuedSale | null {
  const op = entry.operation;
  if (op.kind !== "api.call" || op.tag !== SALE_TAG) return null;
  const body = op.body as Partial<SaleBody>;
  if (typeof body.clientSaleId !== "string" || !Array.isArray(body.lines)) return null;
  let total = BigInt(0);
  const lines = body.lines.flatMap((l) => {
    const price = toCents(String(l.unitPrice));
    const quantity = Number(l.quantity);
    if (price === null || !Number.isInteger(quantity)) return [];
    total += price * BigInt(quantity);
    return [{ productId: String(l.productId), quantity, unitPrice: String(l.unitPrice) }];
  });
  return {
    entryId: entry.id,
    clientSaleId: body.clientSaleId,
    paymentMethod: String(body.paymentMethod ?? "cash"),
    soldAt: String(body.soldAt ?? ""),
    lines,
    totalAmount: formatCents(total),
    status: entry.status,
    message: entry.message,
  };
}

export type SyncState = "synced" | "waiting" | "needs_attention" | "not_sent";

export const SYNC_LABELS: Record<SyncState, string> = {
  synced: "Confirmed",
  waiting: "Waiting to send",
  needs_attention: "Needs attention",
  not_sent: "Not sent",
};

export function syncStateOf(status: OutboxStatus): SyncState {
  if (status === "conflict") return "needs_attention";
  if (status === "failed") return "not_sent";
  return "waiting";
}

export type HistoryItem =
  | { kind: "confirmed"; key: string; soldAt: string; totalAmount: string; paymentMethod: string; sale: ConfirmedSale }
  | { kind: "queued"; key: string; soldAt: string; totalAmount: string; paymentMethod: string; queued: QueuedSale };

/**
 * Confirmed sales plus the sales still on this phone, newest first. A queued
 * sale whose id already appears among the confirmed ones is dropped: it has just
 * been accepted and must not be counted twice.
 */
export function buildHistory(confirmed: readonly ConfirmedSale[], entries: readonly OutboxEntry[]): HistoryItem[] {
  const confirmedIds = new Set(confirmed.map((s) => s.clientSaleId));
  const items: HistoryItem[] = confirmed.map((sale) => ({
    kind: "confirmed",
    key: sale.id,
    soldAt: sale.soldAt,
    totalAmount: sale.totalAmount,
    paymentMethod: sale.paymentMethod,
    sale,
  }));
  for (const entry of entries) {
    const queued = queuedSale(entry);
    if (!queued || confirmedIds.has(queued.clientSaleId)) continue;
    items.push({
      kind: "queued",
      key: `local-${queued.clientSaleId}`,
      soldAt: queued.soldAt,
      totalAmount: queued.totalAmount,
      paymentMethod: queued.paymentMethod,
      queued,
    });
  }
  return items.sort((a, b) => (a.soldAt < b.soldAt ? 1 : a.soldAt > b.soldAt ? -1 : 0));
}

/** Totals of the sales on this phone that AKA LOZI has not confirmed yet. */
export function unconfirmedTotals(
  entries: readonly OutboxEntry[],
  confirmedIds: ReadonlySet<string> = new Set(),
): { count: number; amount: string; needAttention: number } {
  let count = 0;
  let needAttention = 0;
  let amount = BigInt(0);
  for (const entry of entries) {
    const q = queuedSale(entry);
    if (!q || confirmedIds.has(q.clientSaleId)) continue;
    count += 1;
    if (q.status === "conflict" || q.status === "failed") needAttention += 1;
    amount += toCents(q.totalAmount) ?? BigInt(0);
  }
  return { count, amount: formatCents(amount), needAttention };
}

export function findQueuedSale(entries: readonly OutboxEntry[], clientSaleId: string): QueuedSale | null {
  for (const entry of entries) {
    const q = queuedSale(entry);
    if (q && q.clientSaleId === clientSaleId) return q;
  }
  return null;
}
