import { ApiClientError } from "@/services/api-client";
import {
  createExpensesApi,
  expensePath,
  type AuthorizedRequest,
} from "@/features/expenses/expenses-api";
import { createExpenseDraftStore } from "@/features/expenses/draft-store";
import { saveExpenseDraft } from "@/features/expenses/submit-pipeline";
import { deleteLocalReceipt, uploadReceipt } from "@/features/expenses/receipts";
import type { OperationHandler, OutboxOperation } from "@/offline/outbox";

/**
 * Sends one outbox entry using the same backend calls the online screens use.
 * Progress (e.g. the server id of a newly created expense) is written back to
 * the entry after each step, so a retry continues instead of starting over.
 */
export function createOutboxHandler(
  request: AuthorizedRequest,
  userId: string,
): OperationHandler {
  return async (entry, progress) => {
    const op = entry.operation;
    switch (op.kind) {
      case "expense.save":
        await sendExpenseSave(request, userId, op, progress);
        return;
      case "expense.decision":
        await sendDecision(request, op);
        return;
      case "api.call":
        await request(op.path, {
          method: op.method,
          body: op.body,
          headers: op.idempotencyKey ? { "Idempotency-Key": op.idempotencyKey } : undefined,
        });
        return;
      case "receipt.upload":
        await uploadReceipt(request, op.businessId, op.expenseId, op.receipt);
        deleteLocalReceipt(op.receipt.localUri);
        return;
    }
  };
}

type ExpenseSaveOp = Extract<OutboxOperation, { kind: "expense.save" }>;
type DecisionOp = Extract<OutboxOperation, { kind: "expense.decision" }>;

async function sendExpenseSave(
  request: AuthorizedRequest,
  userId: string,
  op: ExpenseSaveOp,
  progress: (operation: OutboxOperation) => void,
): Promise<void> {
  const api = createExpensesApi(request, op.businessId);
  const store = createExpenseDraftStore();
  store.replace(op.draft);
  const unsubscribe = store.subscribe(() => {
    const draft = store.get();
    if (draft) progress({ ...op, draft });
  });

  try {
    try {
      await saveExpenseDraft(api, store, { submit: op.submit });
      cleanUpSentReceipts(store.get()?.receipts);
    } catch (error) {
      // A create that reached the server but whose reply was lost: the retry
      // hits the unique reference number. Adopt the expense we created.
      const draft = store.get();
      if (
        draft &&
        !draft.expenseId &&
        error instanceof ApiClientError &&
        error.status === 409 &&
        /reference number already exists/i.test(error.message)
      ) {
        const reference = draft.values.referenceNumber.trim();
        const mine = (await api.list()).find(
          (e) => e.referenceNumber === reference && e.createdByUserId === userId,
        );
        if (!mine) throw error;
        store.markSaved(mine);
        await saveExpenseDraft(api, store, { submit: op.submit });
        cleanUpSentReceipts(store.get()?.receipts);
        return;
      }
      throw error;
    }
  } finally {
    unsubscribe();
  }
}

async function sendDecision(request: AuthorizedRequest, op: DecisionOp): Promise<void> {
  const body: Record<string, unknown> = {
    approvalRoundId: op.approvalRoundId,
    expenseRevisionNumber: op.expenseRevisionNumber,
  };
  if (op.decision === "reject") body.comment = op.comment ?? "";
  await request(expensePath(op.businessId, op.expenseId, op.decision), {
    method: "POST",
    body,
  });
}

function cleanUpSentReceipts(receipts: readonly { uploaded: boolean; localUri: string }[] | undefined) {
  receipts?.forEach((r) => {
    if (r.uploaded) deleteLocalReceipt(r.localUri);
  });
}
