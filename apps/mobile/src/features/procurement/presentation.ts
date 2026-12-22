import type { BadgeTone } from "@/components/ui";
import type {
  LedgerAccountOption,
  ProcurementCategory,
  PurchaseOrderStatus,
} from "@/features/procurement/model";

export const PO_STATUS_PRESENTATION: Record<
  PurchaseOrderStatus,
  { label: string; tone: BadgeTone; requestLabel: string }
> = {
  pending_approval: { label: "Waiting for approval", tone: "warning", requestLabel: "Pending" },
  approved: { label: "Approved · Awaiting delivery", tone: "brand", requestLabel: "Approved" },
  partially_received: { label: "Partly delivered", tone: "accent", requestLabel: "Approved" },
  received: { label: "Delivered", tone: "success", requestLabel: "Approved" },
  rejected: { label: "Rejected", tone: "danger", requestLabel: "Rejected" },
  cancelled: { label: "Cancelled", tone: "neutral", requestLabel: "Cancelled" },
};

export const CATEGORY_LABELS: Record<string, string> = {
  peanuts: "Peanuts",
  packaging_materials: "Packaging materials",
  jars_and_lids: "Jars & lids",
  labels: "Labels",
  other_raw_materials: "Other raw materials",
  production_equipment: "Production equipment",
  maintenance_materials: "Maintenance materials",
  other_business_supplies: "Other business supplies",
};

export const CATEGORY_ICONS: Record<string, string> = {
  peanuts: "nutrition-outline",
  packaging_materials: "cube-outline",
  jars_and_lids: "flask-outline",
  labels: "pricetag-outline",
  other_raw_materials: "leaf-outline",
  production_equipment: "construct-outline",
  maintenance_materials: "hammer-outline",
  other_business_supplies: "briefcase-outline",
};

/** Equipment and supplies are expenses; every other category is stock kept in Inventory. */
const EXPENSE_CATEGORIES: readonly ProcurementCategory[] = [
  "production_equipment",
  "maintenance_materials",
  "other_business_supplies",
];

/**
 * The account a line is booked to (required by the backend). Defaults follow
 * the chart of accounts: stock goods → Inventory (1200), everything else →
 * Operating expenses (5100). Only active asset/expense accounts qualify.
 */
export function defaultLedgerAccount(
  category: ProcurementCategory,
  accounts: readonly LedgerAccountOption[],
): LedgerAccountOption | null {
  const usable = usableLedgerAccounts(accounts);
  const key = EXPENSE_CATEGORIES.includes(category) ? "operating_expenses" : "inventory";
  return usable.find((a) => a.systemKey === key) ?? null;
}

export function usableLedgerAccounts(
  accounts: readonly LedgerAccountOption[],
): LedgerAccountOption[] {
  // Money accounts (cash, bank, receivables...) are assets too, but goods are
  // never booked to them; offer only the stock and expense accounts.
  const allowedKeys = new Set([
    "inventory",
    "cost_of_goods_sold",
    "operating_expenses",
  ]);
  return accounts.filter(
    (a) =>
      a.isActive &&
      (a.accountType === "asset" || a.accountType === "expense") &&
      (a.systemKey ? allowedKeys.has(a.systemKey) : a.accountType === "expense"),
  );
}

/** "12.500" → "12.5", "3.000" → "3" (display only). */
export function formatQuantity(value: string): string {
  if (!value.includes(".")) return value;
  return value.replace(/\.?0+$/, "");
}
