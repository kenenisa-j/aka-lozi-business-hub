import { InvalidPayloadError } from "@/features/dashboard/parsers";
import {
  FUNDING_TREATMENTS,
  type ApprovalRound,
  type Expense,
  type ExpenseCategory,
  type ExpenseStatus,
  type FounderAllocation,
  type FounderApproval,
  type FundingTreatment,
  type SubmitResult,
} from "@/types/expenses";

/**
 * Runtime parsers for the expense endpoints. Each throws InvalidPayloadError
 * when the server response does not match the verified contract.
 *
 * - GET  expenses                     -> { expenses: Expense[] }
 * - GET  expenses/{id}, POST, PATCH   -> { expense: Expense }
 * - GET  expense-categories           -> { categories: ExpenseCategory[] }
 * - GET  expenses/{id}/approvals      -> { approvalRounds: ApprovalRound[] } (partners)
 * - POST expenses/{id}/submit         -> { approvalRound, idempotent, allocations? }
 * - PATCH expenses/{id}/funding-treatment -> { expense, idempotent }
 */

type Rec = Record<string, unknown>;

const STATUSES: readonly ExpenseStatus[] = [
  "draft",
  "pending_approval",
  "rejected",
  "approved",
  "posted",
  "voided",
];
const DECISIONS = ["pending", "approved", "rejected"] as const;
const ROUND_STATUSES = ["pending", "approved", "rejected", "superseded"] as const;

function isRecord(value: unknown): value is Rec {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function str(record: Rec, key: string, what: string): string {
  const value = record[key];
  if (typeof value !== "string") throw new InvalidPayloadError(what);
  return value;
}

function optStr(record: Rec, key: string): string | null {
  const value = record[key];
  return typeof value === "string" ? value : null;
}

function oneOf<T extends string>(value: unknown, allowed: readonly T[], what: string): T {
  if (typeof value === "string" && (allowed as readonly string[]).includes(value)) {
    return value as T;
  }
  throw new InvalidPayloadError(what);
}

function funding(value: unknown, what: string): FundingTreatment | null {
  return value === null || value === undefined ? null : oneOf(value, FUNDING_TREATMENTS, what);
}

/** Postgres numeric may arrive as a string; tolerate a JSON number defensively. */
function money(record: Rec, key: string, what: string): string {
  const value = record[key];
  if (typeof value === "string") return value;
  if (typeof value === "number" && Number.isFinite(value)) return value.toFixed(2);
  throw new InvalidPayloadError(what);
}

export function parseExpense(value: unknown): Expense {
  const what = "expense";
  if (!isRecord(value)) throw new InvalidPayloadError(what);
  const revision = value.revisionNumber;
  if (typeof revision !== "number" || !Number.isInteger(revision)) {
    throw new InvalidPayloadError(what);
  }
  return {
    id: str(value, "id", what),
    referenceNumber: str(value, "referenceNumber", what),
    description: str(value, "description", what),
    categoryId: str(value, "categoryId", what),
    amount: money(value, "amount", what),
    currency: optStr(value, "currency") ?? "ETB",
    expenseDate: str(value, "expenseDate", what),
    createdByUserId: str(value, "createdByUserId", what),
    status: oneOf(value.status, STATUSES, what),
    paymentStatus: optStr(value, "paymentStatus"),
    fundingTreatment: funding(value.fundingTreatment, what),
    revisionNumber: revision,
    createdAt: optStr(value, "createdAt"),
    updatedAt: optStr(value, "updatedAt"),
  };
}

export function parseExpenseList(payload: unknown): Expense[] {
  if (!isRecord(payload) || !Array.isArray(payload.expenses)) {
    throw new InvalidPayloadError("expense list");
  }
  return payload.expenses.map(parseExpense);
}

export function parseExpenseEnvelope(payload: unknown): Expense {
  if (!isRecord(payload)) throw new InvalidPayloadError("expense");
  return parseExpense(payload.expense);
}

export function parseCategoryList(payload: unknown): ExpenseCategory[] {
  const what = "expense category";
  if (!isRecord(payload) || !Array.isArray(payload.categories)) {
    throw new InvalidPayloadError(what);
  }
  return payload.categories.map((item) => {
    if (!isRecord(item)) throw new InvalidPayloadError(what);
    return {
      id: str(item, "id", what),
      name: str(item, "name", what),
      description: optStr(item, "description"),
      isActive: item.isActive === true,
    };
  });
}

function parseApproval(value: unknown): FounderApproval {
  const what = "approval";
  if (!isRecord(value)) throw new InvalidPayloadError(what);
  return {
    founderUserId: str(value, "founderUserId", what),
    decision: oneOf(value.decision, DECISIONS, what),
    comment: optStr(value, "comment"),
    decidedAt: optStr(value, "decidedAt"),
  };
}

function parseAllocation(value: unknown): FounderAllocation {
  const what = "allocation";
  if (!isRecord(value)) throw new InvalidPayloadError(what);
  return {
    founderUserId: str(value, "founderUserId", what),
    founderNameSnapshot: optStr(value, "founderNameSnapshot"),
    allocationAmount: money(value, "allocationAmount", what),
  };
}

export function parseApprovalRounds(payload: unknown): ApprovalRound[] {
  const what = "approval history";
  if (!isRecord(payload) || !Array.isArray(payload.approvalRounds)) {
    throw new InvalidPayloadError(what);
  }
  return payload.approvalRounds.map((round) => {
    if (!isRecord(round) || typeof round.revisionNumber !== "number") {
      throw new InvalidPayloadError(what);
    }
    return {
      id: str(round, "id", what),
      revisionNumber: round.revisionNumber,
      status: oneOf(round.status, ROUND_STATUSES, what),
      fundingTreatment: funding(round.fundingTreatment, what),
      submittedByUserId: str(round, "submittedByUserId", what),
      submittedAt: optStr(round, "submittedAt"),
      completedAt: optStr(round, "completedAt"),
      approvals: Array.isArray(round.approvals) ? round.approvals.map(parseApproval) : [],
      allocations: Array.isArray(round.allocations)
        ? round.allocations.map(parseAllocation)
        : [],
    };
  });
}

export function parseSubmitResult(payload: unknown): SubmitResult {
  const what = "submission result";
  if (!isRecord(payload) || !isRecord(payload.approvalRound)) {
    throw new InvalidPayloadError(what);
  }
  const round = payload.approvalRound;
  if (typeof round.revisionNumber !== "number") throw new InvalidPayloadError(what);
  return {
    approvalRoundId: str(round, "id", what),
    approvalRoundStatus: oneOf(round.status, ROUND_STATUSES, what),
    revisionNumber: round.revisionNumber,
    idempotent: payload.idempotent === true,
  };
}

/** PATCH funding-treatment returns `{ expense, idempotent }`. */
export function parseFundingResult(payload: unknown): Expense {
  return parseExpenseEnvelope(payload);
}
