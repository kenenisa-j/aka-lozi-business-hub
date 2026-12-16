import { createHash } from "node:crypto";
import {
  formatScaledBigIntToDecimal,
  parseDecimalToScaledBigInt,
} from "./money.ts";

export function normalizePaymentAmount(amount: string): string {
  const minor = parseDecimalToScaledBigInt(amount, 2);
  if (minor <= 0n) {
    throw new Error("Conflict: payment amount must be greater than zero");
  }
  return formatScaledBigIntToDecimal(minor, 2);
}

export function hashCanonicalRequest(
  fields: Readonly<Record<string, string | null>>,
): string {
  const canonicalFields = Object.entries(fields).sort(([left], [right]) =>
    left < right ? -1 : left > right ? 1 : 0,
  );
  return createHash("sha256")
    .update(JSON.stringify(canonicalFields))
    .digest("hex");
}

export interface PaymentAmount {
  id: string;
  amount: string;
}

export interface PaymentReversalAmount {
  paymentId: string;
  amount: string;
}

export type DerivedPaymentStatus = "unpaid" | "partially_paid" | "fully_paid";

export function derivePaymentStatus(
  netPaidMinorAmount: bigint,
  expenseAmountMinor: bigint,
): DerivedPaymentStatus {
  if (
    netPaidMinorAmount < 0n ||
    expenseAmountMinor <= 0n ||
    netPaidMinorAmount > expenseAmountMinor
  ) {
    throw new Error("Conflict: invalid net payment amount for expense");
  }
  if (netPaidMinorAmount === 0n) {
    return "unpaid";
  }
  return netPaidMinorAmount === expenseAmountMinor
    ? "fully_paid"
    : "partially_paid";
}

export function netPaidMinor(
  payments: readonly PaymentAmount[],
  reversals: readonly PaymentReversalAmount[],
): bigint {
  const reversedByPayment = new Map<string, bigint>();
  for (const reversal of reversals) {
    const previous = reversedByPayment.get(reversal.paymentId) ?? 0n;
    reversedByPayment.set(
      reversal.paymentId,
      previous + parseDecimalToScaledBigInt(reversal.amount, 2),
    );
  }

  let net = 0n;
  for (const payment of payments) {
    const amount = parseDecimalToScaledBigInt(payment.amount, 2);
    const reversed = reversedByPayment.get(payment.id) ?? 0n;
    if (reversed > amount) {
      throw new Error("Conflict: payment reversals exceed the original amount");
    }
    net += amount - reversed;
  }
  return net;
}

export function assertReversalWithinRemaining(
  paymentAmount: string,
  alreadyReversedAmount: string,
  requestedAmount: string,
): void {
  const original = parseDecimalToScaledBigInt(paymentAmount, 2);
  const reversed = parseDecimalToScaledBigInt(alreadyReversedAmount, 2);
  const requested = parseDecimalToScaledBigInt(requestedAmount, 2);
  if (
    original <= 0n ||
    reversed < 0n ||
    requested <= 0n ||
    reversed + requested > original
  ) {
    throw new Error(
      "Conflict: reversal amount exceeds the unreversed payment amount",
    );
  }
}
