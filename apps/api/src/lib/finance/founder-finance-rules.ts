import type { founderFinanceTransactionTypeEnum } from "@/db/schema";
import { normalizePaymentAmount } from "./payment-integrity.ts";
import type { JournalLineInput } from "./ledger-rules.ts";
import { parseDecimalToScaledBigInt } from "./money.ts";

export type FounderFinanceTransactionType =
  (typeof founderFinanceTransactionTypeEnum.enumValues)[number];

export interface FounderFinanceJournalAccounts {
  businessLoansPayable: string;
  founderAdvancesReceivable: string;
  founderCapitalContributions: string;
  founderDistributions: string;
  founderLoansPayable: string;
  founderSalaryExpense: string;
  founderSalaryPayable: string;
  founderWithdrawals: string;
}

export interface FounderFinanceJournalInput {
  transactionType: FounderFinanceTransactionType;
  amount: string;
  founderUserId: string | null;
  financialAccountId: string | null;
  financialLedgerAccountId: string | null;
}

export function founderRequiredForTransaction(
  transactionType: FounderFinanceTransactionType,
): boolean {
  return ![
    "business_loan_received",
    "business_loan_repayment",
    "reversal",
  ].includes(transactionType);
}

export function relatedTransactionRequired(
  transactionType: FounderFinanceTransactionType,
): boolean {
  return [
    "business_loan_repayment",
    "founder_loan_repayment",
    "founder_advance_repayment",
    "founder_salary_payment",
    "reversal",
  ].includes(transactionType);
}

export function financialAccountRequired(
  transactionType: FounderFinanceTransactionType,
): boolean {
  return !["founder_salary_accrual", "reversal"].includes(transactionType);
}

export function buildFounderFinanceJournalLines(
  input: FounderFinanceJournalInput,
  accounts: FounderFinanceJournalAccounts,
): JournalLineInput[] {
  const amount = normalizePaymentAmount(input.amount);
  const founderUserId = input.founderUserId;
  const financialLedgerAccountId = input.financialLedgerAccountId;
  const financialAccountId = input.financialAccountId;
  const requiresFounder = founderRequiredForTransaction(input.transactionType);
  if (requiresFounder && !founderUserId) {
    throw new Error("Conflict: this founder finance transaction requires a founder");
  }
  if (financialAccountRequired(input.transactionType)) {
    if (!financialLedgerAccountId || !financialAccountId) {
      throw new Error("Conflict: an active mapped financial account is required");
    }
  } else if (financialLedgerAccountId || financialAccountId) {
    throw new Error("Conflict: this transaction type cannot reference a financial account");
  }

  const line = (
    accountId: string,
    side: "debit" | "credit",
    options: {
      founderUserId?: string | null;
      financialAccountId?: string | null;
    } = {},
  ): JournalLineInput => ({
    accountId,
    debitAmount: side === "debit" ? amount : "0.00",
    creditAmount: side === "credit" ? amount : "0.00",
    founderUserId: options.founderUserId ?? null,
    financialAccountId: options.financialAccountId ?? null,
  });
  const bankDebit = () =>
    line(financialLedgerAccountId!, "debit", { financialAccountId });
  const bankCredit = () =>
    line(financialLedgerAccountId!, "credit", { financialAccountId });
  const debitFounderAccount = (accountId: string) =>
    line(accountId, "debit", { founderUserId });
  const creditFounderAccount = (accountId: string) =>
    line(accountId, "credit", { founderUserId });

  switch (input.transactionType) {
    case "capital_contribution":
    case "additional_capital_investment":
      return [
        bankDebit(),
        creditFounderAccount(accounts.founderCapitalContributions),
      ];
    case "founder_loan":
      return [bankDebit(), creditFounderAccount(accounts.founderLoansPayable)];
    case "business_loan_received":
      return [bankDebit(), line(accounts.businessLoansPayable, "credit")];
    case "business_loan_repayment":
      return [line(accounts.businessLoansPayable, "debit"), bankCredit()];
    case "founder_loan_repayment":
      return [debitFounderAccount(accounts.founderLoansPayable), bankCredit()];
    case "founder_advance":
      return [
        line(accounts.founderAdvancesReceivable, "debit", { founderUserId }),
        bankCredit(),
      ];
    case "founder_advance_repayment":
      return [
        bankDebit(),
        line(accounts.founderAdvancesReceivable, "credit", { founderUserId }),
      ];
    case "founder_withdrawal":
      return [debitFounderAccount(accounts.founderWithdrawals), bankCredit()];
    case "profit_distribution":
      return [debitFounderAccount(accounts.founderDistributions), bankCredit()];
    case "founder_salary_accrual":
      return [
        line(accounts.founderSalaryExpense, "debit"),
        creditFounderAccount(accounts.founderSalaryPayable),
      ];
    case "founder_salary_payment":
      return [debitFounderAccount(accounts.founderSalaryPayable), bankCredit()];
    case "reversal":
      throw new Error(
        "Conflict: reversals must use the compensating journal workflow",
      );
  }
}

export function getOutstandingAmountMinor(
  principal: string,
  settledAmounts: readonly string[],
): bigint {
  const principalMinor = parseDecimalToScaledBigInt(principal, 2);
  if (principalMinor <= 0n) {
    throw new Error("Conflict: source amount must be positive");
  }
  const settledMinor = settledAmounts.reduce(
    (total, amount) => total + parseDecimalToScaledBigInt(amount, 2),
    0n,
  );
  if (settledMinor < 0n || settledMinor > principalMinor) {
    throw new Error("Conflict: related transactions exceed their source amount");
  }
  return principalMinor - settledMinor;
}
