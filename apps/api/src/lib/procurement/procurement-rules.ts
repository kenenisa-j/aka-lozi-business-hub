import {
  formatScaledBigIntToDecimal,
  parseDecimalToScaledBigInt,
} from "../finance/money.ts";

const QUANTITY_PATTERN = /^\d{1,11}(?:\.\d{1,3})?$/;
const MONEY_PATTERN = /^\d{1,16}(?:\.\d{1,2})?$/;

export interface ProcurementLineAmounts {
  quantity: string;
  unitPrice: string;
  discountAmount: string;
  taxAmount: string;
  subtotal: string;
  totalAmount: string;
}

export function normalizeProcurementQuantity(value: string): string {
  const trimmed = value.trim();
  if (!QUANTITY_PATTERN.test(trimmed)) {
    throw new Error("Conflict: quantity must use up to 3 decimal places");
  }
  const quantityMilli = parseDecimalToScaledBigInt(trimmed, 3);
  if (quantityMilli <= 0n) {
    throw new Error("Conflict: quantity must be greater than zero");
  }
  return formatScaledBigIntToDecimal(quantityMilli, 3);
}

export function normalizeProcurementMoney(value: string): string {
  const trimmed = value.trim();
  if (!MONEY_PATTERN.test(trimmed)) {
    throw new Error("Conflict: monetary values must use up to 2 decimal places");
  }
  return formatScaledBigIntToDecimal(
    parseDecimalToScaledBigInt(trimmed, 2),
    2,
  );
}

export function calculateProcurementLineAmounts(input: {
  quantity: string;
  unitPrice: string;
  discountAmount: string;
  taxAmount: string;
}): ProcurementLineAmounts {
  const quantity = normalizeProcurementQuantity(input.quantity);
  const unitPrice = normalizeProcurementMoney(input.unitPrice);
  const discountAmount = normalizeProcurementMoney(input.discountAmount);
  const taxAmount = normalizeProcurementMoney(input.taxAmount);
  const quantityMilli = parseDecimalToScaledBigInt(quantity, 3);
  const unitPriceMinor = parseDecimalToScaledBigInt(unitPrice, 2);
  const discountMinor = parseDecimalToScaledBigInt(discountAmount, 2);
  const taxMinor = parseDecimalToScaledBigInt(taxAmount, 2);
  if (unitPriceMinor < 0n || discountMinor < 0n || taxMinor < 0n) {
    throw new Error("Conflict: price, discount, and tax cannot be negative");
  }

  const grossMinor = (quantityMilli * unitPriceMinor + 500n) / 1000n;
  if (discountMinor > grossMinor) {
    throw new Error("Conflict: discount cannot exceed the line subtotal");
  }
  return {
    quantity,
    unitPrice,
    discountAmount,
    taxAmount,
    subtotal: formatScaledBigIntToDecimal(grossMinor, 2),
    totalAmount: formatScaledBigIntToDecimal(
      grossMinor - discountMinor + taxMinor,
      2,
    ),
  };
}

export function prorateProcurementAmount(
  amount: string,
  partQuantity: string,
  totalQuantity: string,
): string {
  const amountMinor = parseDecimalToScaledBigInt(
    normalizeProcurementMoney(amount),
    2,
  );
  const partMilli = parseDecimalToScaledBigInt(
    normalizeProcurementQuantity(partQuantity),
    3,
  );
  const totalMilli = parseDecimalToScaledBigInt(
    normalizeProcurementQuantity(totalQuantity),
    3,
  );
  if (partMilli > totalMilli) {
    throw new Error("Conflict: quantity cannot exceed the original quantity");
  }
  return formatScaledBigIntToDecimal(
    (amountMinor * partMilli + totalMilli / 2n) / totalMilli,
    2,
  );
}

export function subtractProcurementAmounts(
  total: string,
  ...deductions: readonly string[]
): string {
  let result = parseDecimalToScaledBigInt(
    normalizeProcurementMoney(total),
    2,
  );
  for (const deduction of deductions) {
    result -= parseDecimalToScaledBigInt(
      normalizeProcurementMoney(deduction),
      2,
    );
  }
  if (result < 0n) {
    throw new Error("Conflict: amount exceeds the outstanding balance");
  }
  return formatScaledBigIntToDecimal(result, 2);
}

export function sumProcurementAmounts(amounts: readonly string[]): string {
  const totalMinor = amounts.reduce(
    (total, amount) =>
      total +
      parseDecimalToScaledBigInt(normalizeProcurementMoney(amount), 2),
    0n,
  );
  return formatScaledBigIntToDecimal(totalMinor, 2);
}
