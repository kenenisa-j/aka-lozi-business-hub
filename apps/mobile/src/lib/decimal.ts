/**
 * Exact arithmetic for 2-decimal money strings (Postgres numeric(18,2)).
 * Values are converted to integer cents with BigInt, never to floating point.
 */

const MONEY = /^(-?)(\d+)(?:\.(\d{1,2}))?$/;

function toCents(value: string): bigint | null {
  const match = MONEY.exec(value.trim());
  if (!match) return null;
  const [, sign = "", whole = "0", fraction = ""] = match;
  const cents = BigInt(whole) * BigInt(100) + BigInt(fraction.padEnd(2, "0") || "0");
  return sign === "-" ? -cents : cents;
}

function fromCents(cents: bigint): string {
  const negative = cents < BigInt(0);
  const abs = negative ? -cents : cents;
  const whole = abs / BigInt(100);
  const fraction = (abs % BigInt(100)).toString().padStart(2, "0");
  return `${negative ? "-" : ""}${whole.toString()}.${fraction}`;
}

/** Sums money strings exactly. Returns null if any value is not a valid amount. */
export function sumMoney(values: readonly string[]): string | null {
  let total = BigInt(0);
  for (const value of values) {
    const cents = toCents(value);
    if (cents === null) return null;
    total += cents;
  }
  return fromCents(total);
}

/** The backend's money rule: up to 16 integer digits and 2 decimals. */
export const MONEY_INPUT_PATTERN = /^\d{1,16}(?:\.\d{1,2})?$/;

/**
 * Normalizes user-typed amounts: trims, and removes spaces and thousands
 * separators ("1,200.50" -> "1200.50"). Does not otherwise alter the value.
 */
export function normalizeAmountInput(raw: string): string {
  return raw.trim().replace(/[\s,]/g, "");
}

/** True when a normalized amount is a valid, strictly positive money value. */
export function isPositiveMoney(value: string): boolean {
  return MONEY_INPUT_PATTERN.test(value) && !/^0+(?:\.0+)?$/.test(value);
}
