/**
 * Exact decimal-safe monetary helpers using integer minor units (BigInt).
 * Never uses JavaScript floating-point arithmetic for ETB monetary calculations.
 */

const DECIMAL_PATTERN = /^(-)?(\d+)(?:\.(\d+))?$/;

export function parseDecimalToScaledBigInt(
  value: string,
  scale: number,
): bigint {
  const trimmed = value.trim();
  const match = DECIMAL_PATTERN.exec(trimmed);
  if (!match) {
    throw new Error(`Invalid decimal value: "${value}"`);
  }

  const isNegative = Boolean(match[1]);
  const wholePart = match[2];
  const fracPart = match[3] ?? "";

  if (fracPart.length > scale) {
    throw new Error(
      `Decimal value "${value}" exceeds maximum precision of ${scale} decimal places`,
    );
  }

  const paddedFrac = fracPart.padEnd(scale, "0");
  const combined = BigInt(`${wholePart}${paddedFrac}`);
  return isNegative ? -combined : combined;
}

export function formatScaledBigIntToDecimal(
  amount: bigint,
  scale: number,
): string {
  const isNegative = amount < 0n;
  const abs = isNegative ? -amount : amount;
  const divisor = 10n ** BigInt(scale);
  const whole = abs / divisor;
  const frac = (abs % divisor).toString().padStart(scale, "0");
  return `${isNegative ? "-" : ""}${whole.toString()}.${frac}`;
}

/**
 * Computes `ROUND(quantity * unitCost, 2)` using exact BigInt arithmetic
 * (quantity up to 3 decimal places, unitCost up to 2 decimal places).
 */
export function calculateExpenseLineTotal(
  quantity: string,
  unitCost: string,
): string {
  const qtyMilli = parseDecimalToScaledBigInt(quantity, 3);
  const unitMinor = parseDecimalToScaledBigInt(unitCost, 2);

  if (qtyMilli <= 0n) {
    throw new Error("Quantity must be greater than zero");
  }
  if (unitMinor < 0n) {
    throw new Error("Unit cost cannot be negative");
  }

  // qtyMilli * unitMinor is scaled by 10^5; round half-up to 10^2 (divide by 1000).
  const product = qtyMilli * unitMinor;
  const roundedMinor = (product + 500n) / 1000n;
  return formatScaledBigIntToDecimal(roundedMinor, 2);
}

/**
 * Sums ETB monetary strings (up to 2 decimal places) without floating-point error.
 */
export function sumMonetaryAmounts(amounts: readonly string[]): string {
  let totalMinor = 0n;
  for (const amount of amounts) {
    totalMinor += parseDecimalToScaledBigInt(amount, 2);
  }
  return formatScaledBigIntToDecimal(totalMinor, 2);
}
