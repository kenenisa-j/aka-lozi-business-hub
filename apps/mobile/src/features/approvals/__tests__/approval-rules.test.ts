import { ApiClientError } from "@/services/api-client";
import {
  countRoundApprovals,
  describeDecisionError,
  findCurrentRevisionRound,
  founderDisplayName,
  isFullyApprovedStatus,
  parseApprovalDecisionResponse,
  parseApprovalRoundsResponse,
  validateRejectionReason,
} from "@/features/approvals/parsers";

/** Shapes mirror getExpenseApprovalHistory / decideExpenseApproval responses. */
const history = parseApprovalRoundsResponse({
  approvalRounds: [
    {
      id: "round-2",
      revisionNumber: 2,
      status: "pending",
      submittedByUserId: "f1",
      approvals: [
        { id: "a1", founderUserId: "f1", decision: "approved", comment: null },
        { id: "a2", founderUserId: "f2", decision: "pending", comment: null },
        { id: "a3", founderUserId: "f3", decision: "pending", comment: null },
      ],
      allocations: [
        { founderUserId: "f1", founderNameSnapshot: "Kenenisa Jaleto", allocationAmount: "400.00" },
        { founderUserId: "f2", founderNameSnapshot: "Abdurahman Kero", allocationAmount: "400.00" },
        { founderUserId: "f3", founderNameSnapshot: null, allocationAmount: "400.00" },
      ],
    },
    {
      id: "round-1",
      revisionNumber: 1,
      status: "superseded",
      approvals: [{ id: "a0", founderUserId: "f1", decision: "approved" }],
    },
  ],
});

describe("approval business rules", () => {
  it("binds decisions to the current revision only", () => {
    expect(findCurrentRevisionRound(history, 2)?.id).toBe("round-2");
    expect(findCurrentRevisionRound(history, 3)).toBeNull();
  });

  it("counts progress from server records", () => {
    expect(countRoundApprovals(findCurrentRevisionRound(history, 2))).toEqual({
      approvedCount: 1,
      pendingCount: 2,
      rejectedCount: 0,
      totalCount: 3,
    });
  });

  it("only treats the server's approved/posted status as fully approved", () => {
    expect(isFullyApprovedStatus("pending_approval")).toBe(false);
    expect(isFullyApprovedStatus("approved")).toBe(true);
    expect(isFullyApprovedStatus("posted")).toBe(true);
    const partial = parseApprovalDecisionResponse({
      approval: {},
      approvalRound: { status: "pending" },
      expenseStatus: "pending_approval",
      idempotent: false,
    });
    expect(isFullyApprovedStatus(partial.expenseStatus)).toBe(false);
  });

  it("names founders from the round snapshot, never inventing identities", () => {
    const round = findCurrentRevisionRound(history, 2);
    const members = new Map([["f3", "Abdisa"]]);
    expect(founderDisplayName("f1", round, members, "f1")).toBe("You");
    expect(founderDisplayName("f2", round, members, "f1")).toBe("Abdurahman Kero");
    expect(founderDisplayName("f3", round, members, "f1")).toBe("Abdisa");
    expect(founderDisplayName("f9", round, new Map(), "f1")).toBe("Founding partner");
  });

  it("requires a meaningful rejection reason within the backend limit", () => {
    expect(validateRejectionReason("   ")).not.toBeNull();
    expect(validateRejectionReason("....!!!")).not.toBeNull();
    expect(validateRejectionReason("Receipt is unclear")).toBeNull();
    expect(validateRejectionReason("x".repeat(2001))).toMatch(/2000/);
  });

  it("explains stale, completed and unassigned decisions", () => {
    const conflict = (message: string) => new ApiClientError(message, "CONFLICT", 409);
    expect(describeDecisionError(conflict("Conflict: approval request is stale"))).toMatch(
      /changed since you opened it/,
    );
    expect(
      describeDecisionError(conflict("Conflict: this approval decision is already complete")),
    ).toMatch(/can't be changed/);
    expect(
      describeDecisionError(
        new ApiClientError(
          "Forbidden: this founder has no approval record for the round",
          "FORBIDDEN",
          403,
        ),
      ),
    ).toMatch(/isn't one of the founders/);
  });
});
