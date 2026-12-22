import { InvalidPayloadError } from "@/features/dashboard/parsers";

export type ApprovalDecisionStatus = "pending" | "approved" | "rejected" | "superseded";

export interface ExpenseDetail {
  id: string;
  referenceNumber: string;
  description: string;
  categoryId: string | null;
  amount: string;
  currency: string;
  expenseDate: string;
  status: string;
  fundingTreatment: string | null;
  revisionNumber: number;
  createdByUserId: string | null;
  createdAt: string | null;
}

export interface ApprovalRecord {
  id: string;
  approvalRoundId: string;
  founderUserId: string;
  decision: ApprovalDecisionStatus;
  comment: string | null;
  decidedAt: string | null;
}

export interface ApprovalRound {
  id: string;
  revisionNumber: number;
  status: string;
  fundingTreatment: string | null;
  submittedByUserId: string | null;
  submittedAt: string | null;
  completedAt: string | null;
  finalDecision: string | null;
  approvals: ApprovalRecord[];
  /** Founder names as snapshotted when the round was submitted (historical, not current membership). */
  founderNames: Record<string, string>;
}

export interface BusinessMemberLookup {
  userId: string;
  fullName: string;
  role: string;
}

export interface ExpenseCategoryLookup {
  id: string;
  name: string;
}

export interface ApprovalDecisionResponse {
  expenseStatus: string;
  idempotent: boolean;
  approvalRoundStatus: string | null;
}

type Rec = Record<string, unknown>;

function isRecord(value: unknown): value is Rec {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function str(value: unknown): string | null {
  return typeof value === "string" ? value : null;
}

function num(value: unknown): number | null {
  return typeof value === "number" && Number.isFinite(value) ? value : null;
}

export function parseExpenseDetailResponse(payload: unknown): ExpenseDetail {
  if (!isRecord(payload) || !isRecord(payload.expense)) {
    throw new InvalidPayloadError("expense detail");
  }
  const e = payload.expense;
  const id = str(e.id);
  const amount = str(e.amount);
  const status = str(e.status);
  if (!id || !amount || !status) {
    throw new InvalidPayloadError("expense detail");
  }
  return {
    id,
    referenceNumber: str(e.referenceNumber) ?? "—",
    description: str(e.description) ?? "",
    categoryId: str(e.categoryId),
    amount,
    currency: str(e.currency) ?? "ETB",
    expenseDate: str(e.expenseDate) ?? "",
    status,
    fundingTreatment: str(e.fundingTreatment),
    revisionNumber: num(e.revisionNumber) ?? 1,
    createdByUserId: str(e.createdByUserId),
    createdAt: str(e.createdAt),
  };
}

export function parseApprovalRoundsResponse(payload: unknown): ApprovalRound[] {
  if (!isRecord(payload) || !Array.isArray(payload.approvalRounds)) {
    throw new InvalidPayloadError("approval history");
  }
  return payload.approvalRounds.filter(isRecord).flatMap((r) => {
    const id = str(r.id);
    const revisionNumber = num(r.revisionNumber);
    const status = str(r.status);
    if (!id || revisionNumber === null || !status) {
      return [];
    }
    const rawApprovals = Array.isArray(r.approvals) ? r.approvals : [];
    const approvals: ApprovalRecord[] = rawApprovals
      .filter(isRecord)
      .flatMap((a) => {
        const aId = str(a.id);
        const founderUserId = str(a.founderUserId);
        const decision = str(a.decision);
        if (
          !aId ||
          !founderUserId ||
          (decision !== "pending" &&
            decision !== "approved" &&
            decision !== "rejected" &&
            decision !== "superseded")
        ) {
          return [];
        }
        return [
          {
            id: aId,
            approvalRoundId: str(a.approvalRoundId) ?? id,
            founderUserId,
            decision,
            comment: str(a.comment),
            decidedAt: str(a.decidedAt),
          },
        ];
      });
    const founderNames: Record<string, string> = {};
    (Array.isArray(r.allocations) ? r.allocations : [])
      .filter(isRecord)
      .forEach((allocation) => {
        const founderUserId = str(allocation.founderUserId);
        const name = str(allocation.founderNameSnapshot);
        if (founderUserId && name) founderNames[founderUserId] = name;
      });
    return [
      {
        id,
        revisionNumber,
        status,
        fundingTreatment: str(r.fundingTreatment),
        submittedByUserId: str(r.submittedByUserId),
        submittedAt: str(r.submittedAt),
        completedAt: str(r.completedAt),
        finalDecision: str(r.finalDecision),
        approvals,
        founderNames,
      },
    ];
  });
}

export function parseBusinessMembersEnvelope(
  payload: unknown,
): BusinessMemberLookup[] {
  if (!isRecord(payload) || payload.ok !== true || !isRecord(payload.data)) {
    return [];
  }
  const members = Array.isArray(payload.data.members)
    ? payload.data.members
    : [];
  return members.filter(isRecord).flatMap((m) => {
    const userId = str(m.userId);
    const fullName = str(m.fullName);
    if (!userId || !fullName) return [];
    return [{ userId, fullName, role: str(m.role) ?? "" }];
  });
}

export function parseExpenseCategoriesResponse(
  payload: unknown,
): ExpenseCategoryLookup[] {
  if (!isRecord(payload) || !Array.isArray(payload.categories)) {
    return [];
  }
  return payload.categories.filter(isRecord).flatMap((c) => {
    const id = str(c.id);
    const name = str(c.name);
    if (!id || !name) return [];
    return [{ id, name }];
  });
}

export function parseApprovalDecisionResponse(
  payload: unknown,
): ApprovalDecisionResponse {
  if (!isRecord(payload) || typeof payload.expenseStatus !== "string") {
    throw new InvalidPayloadError("approval decision");
  }
  const roundStatus = isRecord(payload.approvalRound)
    ? str(payload.approvalRound.status)
    : null;
  return {
    expenseStatus: payload.expenseStatus,
    idempotent: payload.idempotent === true,
    approvalRoundStatus: roundStatus,
  };
}

/**
 * Finds the active approval round matching the expense's current revisionNumber
 * so stale rounds from older revisions are never used for approve/reject.
 */
export function findCurrentRevisionRound(
  rounds: readonly ApprovalRound[],
  revisionNumber: number,
): ApprovalRound | null {
  return rounds.find((r) => r.revisionNumber === revisionNumber) ?? null;
}

export function countRoundApprovals(round: ApprovalRound | null): {
  approvedCount: number;
  pendingCount: number;
  rejectedCount: number;
  totalCount: number;
} {
  if (!round) {
    return { approvedCount: 0, pendingCount: 0, rejectedCount: 0, totalCount: 3 };
  }
  let approvedCount = 0;
  let pendingCount = 0;
  let rejectedCount = 0;
  for (const a of round.approvals) {
    if (a.decision === "approved") approvedCount += 1;
    else if (a.decision === "pending") pendingCount += 1;
    else if (a.decision === "rejected") rejectedCount += 1;
  }
  return {
    approvedCount,
    pendingCount,
    rejectedCount,
    totalCount: round.approvals.length || 3,
  };
}

/**
 * Display name for a founder on a round: "You", then the name snapshotted on
 * the round (correct even if membership later changed), then the current
 * member list, then a neutral label. Never invents a person.
 */
export function founderDisplayName(
  founderUserId: string,
  round: Pick<ApprovalRound, "founderNames"> | null,
  members: ReadonlyMap<string, string>,
  currentUserId: string | null,
): string {
  if (founderUserId === currentUserId) return "You";
  return round?.founderNames[founderUserId] ?? members.get(founderUserId) ?? "Founding partner";
}

/** Matches the backend's `isFullyApproved`: only the server's expense status decides. */
export function isFullyApprovedStatus(expenseStatus: string): boolean {
  return expenseStatus === "approved" || expenseStatus === "posted";
}

export const REJECTION_REASON_MIN = 5;
export const REJECTION_REASON_MAX = 2000; // reject route: comment max(2000)

/** A meaningful reason: enough real characters, within the backend limit. */
export function validateRejectionReason(raw: string): string | null {
  const trimmed = raw.trim();
  const letters = trimmed.replace(/[^\p{L}\p{N}]/gu, "");
  if (letters.length < REJECTION_REASON_MIN) {
    return `Please explain the reason (at least ${REJECTION_REASON_MIN} letters or digits).`;
  }
  if (trimmed.length > REJECTION_REASON_MAX) {
    return `Use ${REJECTION_REASON_MAX} characters or fewer.`;
  }
  return null;
}

/** User-facing text for approve/reject failures, mapped from the real backend messages. */
export function describeDecisionError(error: unknown): string {
  const message = error instanceof Error ? error.message : "";
  if (/approval request is stale|round does not match/i.test(message)) {
    return "This request changed since you opened it (edited, resubmitted or already decided). It has been reloaded. Please review the current revision.";
  }
  if (/decision is already complete/i.test(message)) {
    return "You've already recorded a different decision on this revision. Decisions can't be changed.";
  }
  if (/no approval record for the round/i.test(message)) {
    return "Your account isn't one of the founders assigned to approve this revision.";
  }
  if (/Forbidden/i.test(message) || (error as { status?: number } | null)?.status === 403) {
    return "Only founding partners can approve or reject expenses.";
  }
  if ((error as { isConnectivityError?: boolean } | null)?.isConnectivityError) {
    return "Couldn't reach the server. Check your connection; your decision was not recorded.";
  }
  return message.replace(/^(Conflict|Forbidden|Not found):\s*/i, "") || "Something went wrong. Please try again.";
}
