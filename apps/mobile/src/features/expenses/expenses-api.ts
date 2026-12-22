import type { RequestOptions } from "@/services/api-client";
import {
  parseApprovalRounds,
  parseCategoryList,
  parseExpenseEnvelope,
  parseExpenseList,
  parseFundingResult,
  parseSubmitResult,
} from "@/features/expenses/parsers";
import type {
  ApprovalRound,
  Expense,
  ExpenseCategory,
  FundingTreatment,
  SubmitResult,
} from "@/types/expenses";
import { uploadReceipt, type LocalReceipt, type ReceiptAttachment } from "@/features/expenses/receipts";

/** The AuthProvider's `authorizedRequest` (refresh + single retry on 401). */
export type AuthorizedRequest = <T = unknown>(
  path: string,
  options?: Omit<RequestOptions, "accessToken">,
) => Promise<T>;

export interface ExpenseFields {
  referenceNumber: string;
  description: string;
  categoryId: string;
  /** Decimal string, e.g. "1200.50". */
  amount: string;
  /** YYYY-MM-DD */
  expenseDate: string;
}

export function businessPath(businessId: string, suffix: string): string {
  return `/api/v1/businesses/${encodeURIComponent(businessId)}/${suffix}`;
}

export function expensePath(businessId: string, expenseId: string, suffix = ""): string {
  return businessPath(
    businessId,
    `expenses/${encodeURIComponent(expenseId)}${suffix ? `/${suffix}` : ""}`,
  );
}

/** Typed wrappers over the existing `/api/v1/businesses/{businessId}/...` expense routes. */
export function createExpensesApi(request: AuthorizedRequest, businessId: string) {
  return {
    async list(): Promise<Expense[]> {
      return parseExpenseList(await request(businessPath(businessId, "expenses")));
    },
    async get(expenseId: string): Promise<Expense> {
      return parseExpenseEnvelope(await request(expensePath(businessId, expenseId)));
    },
    async categories(): Promise<ExpenseCategory[]> {
      return parseCategoryList(await request(businessPath(businessId, "expense-categories")));
    },
    async approvalHistory(expenseId: string): Promise<ApprovalRound[]> {
      return parseApprovalRounds(
        await request(expensePath(businessId, expenseId, "approvals")),
      );
    },
    async create(fields: ExpenseFields): Promise<Expense> {
      return parseExpenseEnvelope(
        await request(businessPath(businessId, "expenses"), { method: "POST", body: fields }),
      );
    },
    async update(expenseId: string, changes: Partial<ExpenseFields>): Promise<Expense> {
      return parseExpenseEnvelope(
        await request(expensePath(businessId, expenseId), { method: "PATCH", body: changes }),
      );
    },
    async setFundingTreatment(
      expenseId: string,
      fundingTreatment: FundingTreatment,
    ): Promise<Expense> {
      return parseFundingResult(
        await request(expensePath(businessId, expenseId, "funding-treatment"), {
          method: "PATCH",
          body: { fundingTreatment },
        }),
      );
    },
    /** Sends one receipt photo saved on this phone (safe to repeat). */
    async uploadReceipt(expenseId: string, receipt: LocalReceipt): Promise<ReceiptAttachment> {
      return uploadReceipt(request, businessId, expenseId, receipt);
    },
    async submit(expenseId: string, idempotencyKey: string): Promise<SubmitResult> {
      return parseSubmitResult(
        await request(expensePath(businessId, expenseId, "submit"), {
          method: "POST",
          headers: { "Idempotency-Key": idempotencyKey },
        }),
      );
    },
  };
}

export type ExpensesApi = ReturnType<typeof createExpensesApi>;
