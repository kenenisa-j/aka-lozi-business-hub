export interface PlaceholderScreenConfig {
  eyebrow: string;
  title: string;
  subtitle: string;
  icon:
    | "receipt-outline"
    | "checkmark-done-outline"
    | "wallet-outline"
    | "cart-outline"
    | "cube-outline";
  moduleTitle: string;
  summary: string;
  phaseLabel: string;
  plannedCapabilities: readonly string[];
  backendContractNote: string;
}

export const MODULE_PLACEHOLDERS = {
  procurement: {
    eyebrow: "Supply Chain",
    title: "Procurement",
    subtitle: "Suppliers, purchase orders, receipts, and invoices.",
    icon: "cart-outline",
    moduleTitle: "Suppliers & Procurement",
    summary:
      "Manage raw peanut and packaging suppliers, unanimous-approval purchase orders, goods receipts, and supplier settlements.",
    phaseLabel: "Coming soon",
    plannedCapabilities: [
      "Browse supplier directory, balances, and transaction history",
      "Create purchase orders and receive approved deliveries",
      "Record supplier invoices, payments, and payment reversals",
    ],
    backendContractNote:
      "Will connect to /api/v1/businesses/{businessId}/suppliers and purchase-orders endpoints in later phases.",
  },
  inventory: {
    eyebrow: "Warehouse",
    title: "Inventory",
    subtitle: "Stock valuation, opening stock, adjustments, and consumptions.",
    icon: "cube-outline",
    moduleTitle: "Inventory Management",
    summary:
      "Track peanut and supply inventory quantities, weighted-average valuation, and append-only stock movement ledgers.",
    phaseLabel: "Coming soon",
    plannedCapabilities: [
      "View current stock on hand and item valuation",
      "Record opening stock, adjustments, and production consumptions",
      "Audit full append-only stock movement history",
    ],
    backendContractNote:
      "Will connect to /api/v1/businesses/{businessId}/inventory-items endpoints in later phases.",
  },
} as const satisfies Record<string, PlaceholderScreenConfig>;
