import type { ExpenseFields, ExpensesApi } from "@/features/expenses/expenses-api";
import { draftFields, type ExpenseDraft, type ExpenseDraftStore } from "@/features/expenses/draft-store";
import { newIdempotencyKey } from "@/features/expenses/validation";
import type { Expense, SubmitResult } from "@/types/expenses";

/** A problem with the local draft (not a server error); its message is user-facing. */
export class DraftError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "DraftError";
  }
}

export type PipelineResult =
  | { kind: "saved"; expense: Expense }
  | { kind: "submitted"; expenseId: string; result: SubmitResult };

/** Fields that differ from what the server already holds (PATCH body). */
export function changedFields(draft: ExpenseDraft): Partial<ExpenseFields> {
  const fields = draftFields(draft);
  if (!draft.saved) return fields;
  const changes: Partial<ExpenseFields> = {};
  (Object.keys(fields) as (keyof ExpenseFields)[]).forEach((key) => {
    if (fields[key] !== draft.saved?.[key]) changes[key] = fields[key];
  });
  return changes;
}

/**
 * Saves the draft to the server and, when `submit` is true, sends it for
 * three-founder approval. Steps, in order, using only existing endpoints:
 *
 *   1. POST expenses (first time) or PATCH expenses/{id} (only changed fields)
 *   1b. POST expenses/{id}/attachments for receipt photos not sent yet
 *   2. PATCH expenses/{id}/funding-treatment (submit only, if changed)
 *   3. POST expenses/{id}/submit with an Idempotency-Key
 *
 * The store is updated after every successful step, so a retry after a
 * failure never creates a duplicate expense. The submit key is reused only
 * when nothing changed since the previous attempt (the backend rejects a key
 * reused across revisions or funding changes). Nothing is approved here:
 * approval needs all three founders' decisions on the server.
 */
export async function saveExpenseDraft(
  api: ExpensesApi,
  store: ExpenseDraftStore,
  options: { submit: boolean },
): Promise<PipelineResult> {
  const initial = store.get();
  if (!initial) throw new DraftError("No expense in progress.");
  let changed = false;
  let expense: Expense | null = null;

  if (!initial.expenseId) {
    expense = await api.create(draftFields(initial));
    store.markSaved(expense);
    changed = true;
  } else {
    const changes = changedFields(initial);
    if (Object.keys(changes).length > 0) {
      expense = await api.update(initial.expenseId, changes);
      store.markSaved(expense);
      changed = true;
    }
  }

  const afterSave = store.get();
  const expenseId = afterSave?.expenseId;
  if (!afterSave || !expenseId) throw new DraftError("No expense in progress.");

  // Receipt photos go up before submitting, so approvers can see them.
  for (const receipt of afterSave.receipts ?? []) {
    if (receipt.uploaded) continue;
    await api.uploadReceipt(expenseId, receipt);
    store.markReceiptUploaded(receipt.clientUploadId);
  }
  const current = store.get() ?? afterSave;

  if (!options.submit) {
    return { kind: "saved", expense: expense ?? (await api.get(expenseId)) };
  }

  if (!current.fundingTreatment) {
    throw new DraftError("Choose how this expense was funded before submitting.");
  }
  if (current.fundingTreatment !== current.savedFunding) {
    const updated = await api.setFundingTreatment(expenseId, current.fundingTreatment);
    store.markSaved(updated);
    changed = true;
  }

  const key = changed || !current.submitKey ? newIdempotencyKey() : current.submitKey;
  store.setSubmitKey(key);
  const result = await api.submit(expenseId, key);
  return { kind: "submitted", expenseId, result };
}
