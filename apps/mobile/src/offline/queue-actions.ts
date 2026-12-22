import { formatMoney } from "@/lib/format";
import { outbox, type ExpenseDecision, type OutboxEntry, type OutboxSnapshot } from "@/offline/outbox";

/** Queues an approve/reject vote made while offline. It is NOT a decision yet. */
export function queueExpenseDecision(input: {
  businessId: string;
  expenseId: string;
  approvalRoundId: string;
  expenseRevisionNumber: number;
  decision: ExpenseDecision;
  comment: string | null;
  referenceNumber: string;
  amount: string;
  currency: string;
}): OutboxEntry {
  return outbox.enqueue({
    title: `${input.decision === "approve" ? "Approve" : "Reject"} expense ${input.referenceNumber}`,
    subtitle: formatMoney(input.amount, input.currency),
    operation: {
      kind: "expense.decision",
      businessId: input.businessId,
      expenseId: input.expenseId,
      approvalRoundId: input.approvalRoundId,
      expenseRevisionNumber: input.expenseRevisionNumber,
      decision: input.decision,
      comment: input.comment,
    },
  });
}

/** A vote on this expense round that is still waiting on the phone, if any. */
export function findQueuedDecision(
  snapshot: OutboxSnapshot,
  expenseId: string,
  approvalRoundId: string | null,
): (OutboxEntry & { operation: { kind: "expense.decision"; decision: ExpenseDecision } }) | null {
  for (const entry of snapshot.entries) {
    const op = entry.operation;
    if (
      op.kind === "expense.decision" &&
      op.expenseId === expenseId &&
      (approvalRoundId === null || op.approvalRoundId === approvalRoundId)
    ) {
      return entry as OutboxEntry & {
        operation: { kind: "expense.decision"; decision: ExpenseDecision };
      };
    }
  }
  return null;
}
