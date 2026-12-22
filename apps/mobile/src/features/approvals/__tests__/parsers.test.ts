import {
  countRoundApprovals,
  findCurrentRevisionRound,
  parseApprovalDecisionResponse,
  parseApprovalRoundsResponse,
  parseExpenseDetailResponse,
} from "../parsers";

describe("approvals parsers & business rules", () => {
  test("findCurrentRevisionRound matches current expense revision and ignores stale rounds", () => {
    const rounds = parseApprovalRoundsResponse({
      approvalRounds: [
        {
          id: "round-2",
          revisionNumber: 2,
          status: "pending",
          approvals: [
            { id: "a1", founderUserId: "f1", decision: "approved" },
            { id: "a2", founderUserId: "f2", decision: "pending" },
            { id: "a3", founderUserId: "f3", decision: "pending" },
          ],
        },
        {
          id: "round-1",
          revisionNumber: 1,
          status: "superseded",
          approvals: [
            { id: "a0", founderUserId: "f1", decision: "approved" },
          ],
        },
      ],
    });

    const current = findCurrentRevisionRound(rounds, 2);
    expect(current?.id).toBe("round-2");
    expect(countRoundApprovals(current)).toEqual({
      approvedCount: 1,
      pendingCount: 2,
      rejectedCount: 0,
      totalCount: 3,
    });
    expect(findCurrentRevisionRound(rounds, 3)).toBeNull();
  });

  test("parseExpenseDetailResponse and parseApprovalDecisionResponse parse valid payloads", () => {
    const expense = parseExpenseDetailResponse({
      expense: {
        id: "exp-1",
        referenceNumber: "EXP-100",
        description: "Office supplies",
        amount: "12450.00",
        currency: "ETB",
        expenseDate: "2026-12-16",
        status: "pending_approval",
        revisionNumber: 1,
      },
    });
    expect(expense.referenceNumber).toBe("EXP-100");
    expect(expense.revisionNumber).toBe(1);

    const decision = parseApprovalDecisionResponse({
      expenseStatus: "pending_approval",
      idempotent: false,
      approvalRound: { status: "pending" },
    });
    expect(decision).toEqual({
      expenseStatus: "pending_approval",
      idempotent: false,
      approvalRoundStatus: "pending",
    });
  });
});
