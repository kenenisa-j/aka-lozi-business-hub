export const FINANCE_DEFAULTS = {
  currency: "ETB",
  decimalPlaces: 2,
  requiredFounderApprovals: 3,
  ownershipSharesPerFounder: 1,
  timezone: "Africa/Addis_Ababa",
} as const;

export const EXPENSE_STATUSES = [
  "draft",
  "pending_approval",
  "rejected",
  "approved",
  "posted",
  "voided",
] as const;

export const EXPENSE_PAYMENT_METHODS = [
  "cash",
  "bank_transfer",
  "mobile_money",
  "other",
] as const;

export const EXPENSE_PAYMENT_SOURCES = [
  "company_account",
  "personal_funds",
] as const;

export const EXPENSE_PAYMENT_STATUSES = [
  "completed",
  "reversed",
] as const;

export const EXPENSE_PAYMENT_DERIVED_STATUSES = [
  "unpaid",
  "partially_paid",
  "fully_paid",
] as const;

export const EXPENSE_APPROVAL_DECISIONS = [
  "pending",
  "approved",
  "rejected",
] as const;

export const JOURNAL_ENTRY_STATUSES = [
  "draft",
  "posted",
  "reversed",
] as const;

export const FINANCIAL_ACCOUNT_TYPES = [
  "cash",
  "bank",
  "mobile_wallet",
  "other",
] as const;

export type ExpenseStatus = (typeof EXPENSE_STATUSES)[number];
export type ExpensePaymentMethod = (typeof EXPENSE_PAYMENT_METHODS)[number];
export type ExpensePaymentSource = (typeof EXPENSE_PAYMENT_SOURCES)[number];
export type ExpensePaymentStatus = (typeof EXPENSE_PAYMENT_STATUSES)[number];
export type ExpensePaymentDerivedStatus =
  (typeof EXPENSE_PAYMENT_DERIVED_STATUSES)[number];
export type ExpenseApprovalDecision =
  (typeof EXPENSE_APPROVAL_DECISIONS)[number];
export type JournalEntryStatus = (typeof JOURNAL_ENTRY_STATUSES)[number];
export type FinancialAccountType = (typeof FINANCIAL_ACCOUNT_TYPES)[number];
