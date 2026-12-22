import { readJson, writeJson } from "@/offline/kv";
import type { PaymentMethod } from "@/features/expenses/payments";

/**
 * The person who records an expense is the person who paid, so they say how
 * they paid once, while creating it. When all three founders have approved,
 * the payment is then recorded for them automatically. These notes live on the
 * phone only.
 */
const intentKey = (reference: string) => `expense.payIntent.${reference}`;
const doneKey = (expenseId: string) => `expense.autoPaid.${expenseId}`;

export async function saveFundingMethod(reference: string, method: PaymentMethod): Promise<void> {
  await writeJson(intentKey(reference), { method });
}

export async function readFundingMethod(reference: string): Promise<PaymentMethod> {
  const saved = await readJson<{ method?: PaymentMethod }>(intentKey(reference));
  return saved?.method ?? "cash";
}

/** True the first time it is called for an expense, so it is recorded only once. */
export async function claimAutoPayment(expenseId: string): Promise<boolean> {
  if (await readJson<boolean>(doneKey(expenseId))) return false;
  await writeJson(doneKey(expenseId), true);
  return true;
}

export async function releaseAutoPayment(expenseId: string): Promise<void> {
  await writeJson(doneKey(expenseId), false);
}

/** Same key every time, so a repeat can never record the payment twice. */
export const autoPaymentKey = (expenseId: string) => `mobile-autopay-${expenseId}`;
