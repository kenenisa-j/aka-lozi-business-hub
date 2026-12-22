import { createHash } from "node:crypto";

/** Pure sales rules: no database, no framework. Money is handled as whole minor units (cents). */

export const PAYMENT_METHODS = ["cash", "bank_transfer", "mobile_money"] as const;
export type PaymentMethod = (typeof PAYMENT_METHODS)[number];

/** Where the money lands. Cash stays with the operator until a later handover. */
export const PAYMENT_ACCOUNT_CODE: Record<PaymentMethod, string> = {
  cash: "1050",
  bank_transfer: "1010",
  mobile_money: "1020",
};

export const MAX_LINES = 30;
export const MAX_QUANTITY_MILLI = 100_000_000n; // 100,000 units

export function parseQuantityMilli(value: string): bigint {
  const text = String(value).trim();
  if (!/^\d{1,9}(?:\.\d{1,3})?$/.test(text)) {
    throw new Error("Conflict: enter a quantity with at most three decimals");
  }
  const [whole, fraction = ""] = text.split(".");
  const milli = BigInt(whole as string) * 1000n + BigInt(fraction.padEnd(3, "0"));
  if (milli <= 0n) throw new Error("Conflict: the quantity must be above zero");
  if (milli > MAX_QUANTITY_MILLI) throw new Error("Conflict: that quantity is too large");
  return milli;
}

export function parseMoneyMinor(value: string, what: string): bigint {
  const text = String(value).trim();
  if (!/^\d{1,12}(?:\.\d{1,2})?$/.test(text)) {
    throw new Error(`Conflict: ${what} must be an amount in ETB with at most two decimals`);
  }
  const [whole, fraction = ""] = text.split(".");
  return BigInt(whole as string) * 100n + BigInt(fraction.padEnd(2, "0"));
}

export function formatMilli(milli: bigint): string {
  const sign = milli < 0n ? "-" : "";
  const abs = milli < 0n ? -milli : milli;
  return `${sign}${abs / 1000n}.${(abs % 1000n).toString().padStart(3, "0")}`;
}

export function formatMinor(minor: bigint): string {
  const sign = minor < 0n ? "-" : "";
  const abs = minor < 0n ? -minor : minor;
  return `${sign}${abs / 100n}.${(abs % 100n).toString().padStart(2, "0")}`;
}

/** Round half up on a non-negative division. */
function divRound(numerator: bigint, denominator: bigint): bigint {
  return (numerator * 2n + denominator) / (denominator * 2n);
}

/** quantity (milli) x price (minor) -> total (minor), rounded to the nearest cent. */
export function lineTotalMinor(quantityMilli: bigint, priceMinor: bigint): bigint {
  return divRound(quantityMilli * priceMinor, 1000n);
}

/**
 * Cost of `quantityMilli` units at the item's average cost, or null when no cost is known.
 * A cost is only known when stock is on hand AND carries a recorded value; nothing is invented.
 */
export function averageCostMinor(
  valuationMinor: bigint,
  balanceMilli: bigint,
  quantityMilli: bigint,
): { totalMinor: bigint; unitCost4: bigint } | null {
  if (balanceMilli <= 0n || valuationMinor <= 0n || quantityMilli <= 0n) return null;
  const totalMinor = divRound(valuationMinor * quantityMilli, balanceMilli);
  const unitCost4 = divRound(valuationMinor * 100_000n, balanceMilli);
  if (totalMinor <= 0n) return null;
  return { totalMinor, unitCost4 };
}

export function formatUnitCost4(unitCost4: bigint): string {
  return `${unitCost4 / 10000n}.${(unitCost4 % 10000n).toString().padStart(4, "0")}`;
}

/** Calendar date in Addis Ababa (UTC+3, no daylight saving). */
export function addisDate(at: Date): string {
  return new Date(at.getTime() + 3 * 3600_000).toISOString().slice(0, 10);
}

export interface SaleLineInput {
  productId: string;
  quantity: string;
  unitPrice: string;
}

export interface SaleInput {
  clientSaleId: string;
  paymentMethod: PaymentMethod;
  soldAt: Date;
  lines: SaleLineInput[];
}

const PAST_LIMIT_MS = 60 * 24 * 3600_000; // an offline sale may be up to 60 days old
const FUTURE_LIMIT_MS = 10 * 60_000; // phone clocks may be a little ahead

export function assertSoldAt(soldAt: Date, now: Date = new Date()) {
  const t = soldAt.getTime();
  if (Number.isNaN(t)) throw new Error("Conflict: the sale time is not valid");
  if (t > now.getTime() + FUTURE_LIMIT_MS) {
    throw new Error("Conflict: the sale time is in the future. Check the date on the phone.");
  }
  if (t < now.getTime() - PAST_LIMIT_MS) {
    throw new Error("Conflict: this sale is too old to record. Ask a founder to help.");
  }
}

/** Validates the shape of a sale and returns canonical lines. Throws "Conflict:" errors. */
export function normalizeSale(input: SaleInput) {
  if (!PAYMENT_METHODS.includes(input.paymentMethod)) {
    throw new Error("Conflict: choose cash, bank transfer or mobile money");
  }
  if (input.lines.length < 1) throw new Error("Conflict: add at least one product");
  if (input.lines.length > MAX_LINES) throw new Error("Conflict: too many products in one sale");
  const seen = new Set<string>();
  let total = 0n;
  const lines = input.lines.map((line) => {
    if (seen.has(line.productId)) {
      throw new Error("Conflict: each product can appear only once in a sale");
    }
    seen.add(line.productId);
    const quantityMilli = parseQuantityMilli(line.quantity);
    const priceMinor = parseMoneyMinor(line.unitPrice, "the price");
    if (priceMinor <= 0n) throw new Error("Conflict: the price must be above zero");
    const totalMinor = lineTotalMinor(quantityMilli, priceMinor);
    if (totalMinor <= 0n) throw new Error("Conflict: the line total must be above zero");
    total += totalMinor;
    return { productId: line.productId, quantityMilli, priceMinor, totalMinor };
  });
  return { lines, totalMinor: total };
}

/** Same sale id with different content must never be accepted as a retry. */
export function saleRequestHash(
  operatorUserId: string,
  paymentMethod: string,
  soldAtIso: string,
  lines: ReadonlyArray<{ productId: string; quantityMilli: bigint; priceMinor: bigint }>,
): string {
  const canonical = JSON.stringify({
    operatorUserId,
    paymentMethod,
    soldAt: soldAtIso,
    lines: [...lines]
      .sort((a, b) => a.productId.localeCompare(b.productId))
      .map((l) => [l.productId, l.quantityMilli.toString(), l.priceMinor.toString()]),
  });
  return createHash("sha256").update(canonical).digest("hex");
}

/** The price in force at the moment of the sale (not today's price), so offline sales stay honest. */
export function priceAt<T extends { price: string; effectiveFrom: Date }>(
  rows: readonly T[],
  at: Date,
): T | null {
  let best: T | null = null;
  for (const row of rows) {
    if (row.effectiveFrom.getTime() > at.getTime()) continue;
    if (!best || row.effectiveFrom.getTime() >= best.effectiveFrom.getTime()) best = row;
  }
  return best;
}
