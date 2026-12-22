import type { AuthorizedRequest } from "@/features/expenses/expenses-api";
import { businessBase, sendOrQueue } from "@/features/procurement/api";
import type { FundingTreatment } from "@/types/expenses";

/** Recording who actually paid an approved expense. */

export const PAYMENT_METHODS = ["cash", "bank_transfer", "mobile_money", "other"] as const;
export type PaymentMethod = (typeof PAYMENT_METHODS)[number];

export const PAYMENT_METHOD_LABELS: Record<PaymentMethod, string> = {
  cash: "Cash",
  bank_transfer: "Bank transfer",
  mobile_money: "Mobile money",
  other: "Other",
};

export interface ExpensePayment {
  id: string;
  paidByUserId: string;
  paymentSource: "company_account" | "personal_funds";
  paymentMethod: PaymentMethod;
  amount: string;
  netAmount: string;
  paymentDate: string;
  externalReference: string | null;
  reversalStatus: string;
}

export const paymentPaths = {
  payments: (b: string, expenseId: string) =>
    `${businessBase(b)}/expenses/${encodeURIComponent(expenseId)}/payments`,
  accounts: (b: string) => `${businessBase(b)}/financial-accounts`,
};

type Rec = Record<string, unknown>;
const isRecord = (v: unknown): v is Rec => typeof v === "object" && v !== null && !Array.isArray(v);

function invalid(): Error {
  const error = new Error("AKA LOZI sent an unexpected payment response.");
  error.name = "InvalidPayloadError";
  return error;
}

function text(r: Rec, key: string): string {
  const v = r[key];
  if (typeof v !== "string") throw invalid();
  return v;
}

export function parseExpensePayments(payload: unknown): ExpensePayment[] {
  const list = Array.isArray(payload)
    ? payload
    : isRecord(payload) && Array.isArray(payload.payments)
      ? payload.payments
      : null;
  if (!list) throw invalid();
  return list.map((raw): ExpensePayment => {
    if (!isRecord(raw)) throw invalid();
    const source = text(raw, "paymentSource");
    const method = text(raw, "paymentMethod") as PaymentMethod;
    if (source !== "company_account" && source !== "personal_funds") throw invalid();
    return {
      id: text(raw, "id"),
      paidByUserId: text(raw, "paidByUserId"),
      paymentSource: source,
      paymentMethod: PAYMENT_METHODS.includes(method) ? method : "other",
      amount: text(raw, "amount"),
      netAmount: typeof raw.netAmount === "string" ? raw.netAmount : text(raw, "amount"),
      paymentDate: text(raw, "paymentDate"),
      externalReference: typeof raw.externalReference === "string" ? raw.externalReference : null,
      reversalStatus: typeof raw.reversalStatus === "string" ? raw.reversalStatus : "not_reversed",
    };
  });
}

// ------------------------------------------------------------ exact money maths

function toCents(value: string): bigint {
  const match = /^(\d+)(?:\.(\d{1,2}))?$/.exec(value.trim());
  if (!match) return BigInt(0);
  return BigInt(match[1] ?? "0") * BigInt(100) + BigInt((match[2] ?? "").padEnd(2, "0") || "0");
}

function fromCents(cents: bigint): string {
  const whole = cents / BigInt(100);
  const frac = (cents % BigInt(100)).toString().padStart(2, "0");
  return `${whole.toString()}.${frac}`;
}

/** What has actually been paid so far (after any reversals). */
export function totalPaid(payments: readonly ExpensePayment[]): string {
  let total = BigInt(0);
  for (const p of payments) total += toCents(p.netAmount);
  return fromCents(total);
}

/** Expense amount minus what has been paid, never below zero. */
export function amountStillToPay(expenseAmount: string, payments: readonly ExpensePayment[]): string {
  const left = toCents(expenseAmount) - toCents(totalPaid(payments));
  return fromCents(left > BigInt(0) ? left : BigInt(0));
}

export function isValidPaymentAmount(value: string, remaining: string): boolean {
  if (!/^\d{1,16}(?:\.\d{1,2})?$/.test(value.trim())) return false;
  const cents = toCents(value);
  return cents > BigInt(0) && cents <= toCents(remaining);
}

/** Company money is used only for "business money"; every other treatment is a founder paying. */
export function paymentSourceFor(treatment: FundingTreatment): "company_account" | "personal_funds" {
  return treatment === "company_funds" ? "company_account" : "personal_funds";
}

/** Plain-language result of a founder's payment, matching how the books treat it. */
export function paymentConsequence(treatment: FundingTreatment): string {
  switch (treatment) {
    case "company_funds":
      return "The money leaves the business account you choose.";
    case "personal_funds":
      return "Your own share of this expense counts as money you put into the business. The part that covers the other founders' shares is money the business owes you.";
    case "founder_loan":
      return "The whole amount becomes a loan from you. The business owes you this money.";
    case "capital_contribution":
      return "The whole amount counts as money you put into the business. It is not paid back.";
  }
}

// ------------------------------------------------------------ recording

export interface PaymentInput {
  businessId: string;
  expenseId: string;
  treatment: FundingTreatment;
  financialAccountId: string | null;
  paymentMethod: PaymentMethod;
  amount: string;
  paymentDate: string;
  externalReference: string;
  notes: string;
  idempotencyKey: string;
  reference: string;
}

/** Sends the payment now, or keeps it on this phone until it can be sent. */
export function recordPayment(request: AuthorizedRequest, input: PaymentInput) {
  const source = paymentSourceFor(input.treatment);
  return sendOrQueue(
    request,
    {
      businessId: input.businessId,
      method: "POST",
      path: paymentPaths.payments(input.businessId, input.expenseId),
      body: {
        paymentSource: source,
        paymentMethod: input.paymentMethod,
        amount: input.amount.trim(),
        paymentDate: input.paymentDate,
        financialAccountId: source === "company_account" ? input.financialAccountId : null,
        externalReference: input.externalReference.trim() || null,
        notes: input.notes.trim() || null,
      },
      idempotencyKey: input.idempotencyKey,
      tag: "expense.payment",
      refId: input.expenseId,
    },
    { title: `Payment for ${input.reference}`, subtitle: `ETB ${input.amount.trim()}` },
  );
}
