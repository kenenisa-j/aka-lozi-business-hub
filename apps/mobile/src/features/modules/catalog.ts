import type { Ionicons } from "@expo/vector-icons";

export interface ModuleDefinition {
  id:
    | "expenses"
    | "approvals"
    | "finance"
    | "procurement"
    | "inventory"
    | "profile";
  title: string;
  shortDescription: string;
  route:
    | "/(tabs)/expenses"
    | "/(tabs)/approvals"
    | "/(tabs)/finance"
    | "/procurement"
    | "/inventory"
    | "/profile";
  icon: keyof typeof Ionicons.glyphMap;
  phaseLabel: string;
}

export const BUSINESS_MODULES: readonly ModuleDefinition[] = [
  {
    id: "expenses",
    title: "Expenses",
    shortDescription: "Submit, categorize, and track operating expenses.",
    route: "/(tabs)/expenses",
    icon: "receipt-outline",
    phaseLabel: "Planned M3",
  },
  {
    id: "approvals",
    title: "Approvals",
    shortDescription:
      "Three-founder unanimous sign-off queue for expenses, finance, and POs.",
    route: "/(tabs)/approvals",
    icon: "checkmark-done-outline",
    phaseLabel: "Planned M3",
  },
  {
    id: "finance",
    title: "Finance & Ledger",
    shortDescription:
      "Founder balances, accounts, payments, reimbursements, and ledger.",
    route: "/(tabs)/finance",
    icon: "wallet-outline",
    phaseLabel: "Planned M4",
  },
  {
    id: "procurement",
    title: "Procurement",
    shortDescription:
      "Suppliers, purchase orders, goods receipts, and supplier payments.",
    route: "/procurement",
    icon: "cart-outline",
    phaseLabel: "Planned M5",
  },
  {
    id: "inventory",
    title: "Inventory",
    shortDescription:
      "Peanut stock items, opening stock, adjustments, and consumptions.",
    route: "/inventory",
    icon: "cube-outline",
    phaseLabel: "Planned M5",
  },
  {
    id: "profile",
    title: "Profile & Settings",
    shortDescription:
      "Founder account, business workspace, and API environment status.",
    route: "/profile",
    icon: "settings-outline",
    phaseLabel: "Planned M2",
  },
];
