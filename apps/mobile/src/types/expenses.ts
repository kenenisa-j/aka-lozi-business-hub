/**
 * Expense types mirroring the backend contracts in
 * apps/api/src/app/api/v1/businesses/[businessId]/expense* and
 * apps/api/src/db/schema.ts. Money is always a decimal string.
 */

export type ExpenseStatus =
  | "draft"
  | "pending_approval"
  | "rejected"
  | "approved"
  | "posted"
  | "voided";

export type FundingTreatment =
  | "company_funds"
  | "personal_funds"
  | "founder_loan"
  | "capital_contribution";

export const FUNDING_TREATMENTS: readonly FundingTreatment[] = [
  "company_funds",
  "personal_funds",
  "founder_loan",
  "capital_contribution",
];

export interface Expense {
  id: string;
  referenceNumber: string;
  description: string;
  categoryId: string;
  amount: string;
  currency: string;
  expenseDate: string;
  createdByUserId: string;
  status: ExpenseStatus;
  paymentStatus: string | null;
  fundingTreatment: FundingTreatment | null;
  revisionNumber: number;
  createdAt: string | null;
  updatedAt: string | null;
}

export interface ExpenseCategory {
  id: string;
  name: string;
  description: string | null;
  isActive: boolean;
}

export type ApprovalDecision = "pending" | "approved" | "rejected";

export interface FounderApproval {
  founderUserId: string;
  decision: ApprovalDecision;
  comment: string | null;
  decidedAt: string | null;
}

export interface FounderAllocation {
  founderUserId: string;
  founderNameSnapshot: string | null;
  allocationAmount: string;
}

export interface ApprovalRound {
  id: string;
  revisionNumber: number;
  status: "pending" | "approved" | "rejected" | "superseded";
  fundingTreatment: FundingTreatment | null;
  submittedByUserId: string;
  submittedAt: string | null;
  completedAt: string | null;
  approvals: FounderApproval[];
  allocations: FounderAllocation[];
}

/** POST .../expenses/{id}/submit → 201 (new) or 200 (idempotent replay). */
export interface SubmitResult {
  approvalRoundId: string;
  approvalRoundStatus: ApprovalRound["status"];
  revisionNumber: number;
  idempotent: boolean;
}
