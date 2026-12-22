import type { ComponentProps } from "react";
import type { Ionicons } from "@expo/vector-icons";
import type { BadgeTone } from "@/components/ui";
import type { MemberRole } from "@/types/api";
import type { Expense, ExpenseStatus, FundingTreatment } from "@/types/expenses";

export type IconName = ComponentProps<typeof Ionicons>["name"];

// ---------------------------------------------------------------- filters

export type ExpenseFilter = "all" | "pending" | "approved" | "rejected";

export const EXPENSE_FILTERS: readonly { id: ExpenseFilter; label: string }[] = [
  { id: "all", label: "All" },
  { id: "pending", label: "Pending" },
  { id: "approved", label: "Approved" },
  { id: "rejected", label: "Rejected" },
];

/**
 * "Approved" includes posted expenses (approved and recognized in the ledger).
 * Drafts and voided expenses only appear under "All".
 */
export function matchesFilter(status: ExpenseStatus, filter: ExpenseFilter): boolean {
  switch (filter) {
    case "all":
      return true;
    case "pending":
      return status === "pending_approval";
    case "approved":
      return status === "approved" || status === "posted";
    case "rejected":
      return status === "rejected";
  }
}

// ---------------------------------------------------------------- status

export const STATUS_PRESENTATION: Record<ExpenseStatus, { label: string; tone: BadgeTone }> = {
  draft: { label: "Draft", tone: "neutral" },
  pending_approval: { label: "Pending", tone: "warning" },
  approved: { label: "Approved", tone: "success" },
  posted: { label: "Posted", tone: "brand" },
  rejected: { label: "Rejected", tone: "danger" },
  voided: { label: "Voided", tone: "neutral" },
};

export const FUNDING_LABELS: Record<FundingTreatment, { label: string; hint: string }> = {
  company_funds: {
    label: "Business money",
    hint: "The business paid from its own cash, bank or mobile money. Nobody is owed anything.",
  },
  personal_funds: {
    label: "A founder paid, to be paid back",
    hint: "A founder paid from their own pocket. Their own share counts as their investment, and the business pays back the other founders' shares.",
  },
  founder_loan: {
    label: "A founder paid, as a loan",
    hint: "A founder paid from their own pocket and lent it to the business. The whole amount is a loan the business repays later.",
  },
  capital_contribution: {
    label: "A founder paid, as investment",
    hint: "A founder paid from their own pocket and the whole amount counts as money they put into the business. Nothing is paid back.",
  },
};

// ---------------------------------------------------------------- permissions

/**
 * UI gating only — the backend enforces every rule. Based on the seeded
 * role_permissions (expenses.create: partner, manager) and the partner-only
 * submit / funding-treatment / approval-history services.
 */
export function canCreateExpenses(role: MemberRole): boolean {
  return role === "partner" || role === "manager";
}

export function canSubmitExpenses(role: MemberRole): boolean {
  return role === "partner";
}

export function canViewApprovalHistory(role: MemberRole): boolean {
  return role === "partner";
}

/**
 * Editing from mobile is limited to drafts and rejected expenses. (The API also
 * allows material edits to pending/approved expenses, which resets their
 * approvals; that is intentionally not offered here.)
 */
export function canEditExpense(
  expense: Pick<Expense, "status" | "createdByUserId">,
  role: MemberRole,
  userId: string,
): boolean {
  if (expense.status !== "draft" && expense.status !== "rejected") return false;
  if (!canCreateExpenses(role)) return false;
  if (role === "staff" && expense.createdByUserId !== userId) return false;
  return true;
}

// ---------------------------------------------------------------- icons

const CATEGORY_ICON_RULES: readonly [RegExp, IconName][] = [
  [/meal|food|lunch|dinner|entertain|restaurant/i, "restaurant"],
  [/travel|transport|fuel|taxi|flight|vehicle/i, "airplane"],
  [/office|supplies|stationery/i, "briefcase"],
  [/equipment|computer|laptop|hardware|device/i, "desktop"],
  [/utilit|electric|water|power|internet/i, "flash"],
  [/market|advert|promotion/i, "megaphone"],
  [/rent|building|premises/i, "business"],
  [/salary|payroll|wage/i, "people"],
];

/** Icon chosen from the real category name; falls back to a generic receipt. */
export function categoryIcon(name: string | null | undefined): IconName {
  if (!name) return "receipt-outline";
  for (const [pattern, icon] of CATEGORY_ICON_RULES) {
    if (pattern.test(name)) return icon;
  }
  return "ellipsis-horizontal";
}
