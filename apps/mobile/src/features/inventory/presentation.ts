import type { BadgeTone } from "@/components/ui";
import type { InventoryItemDetails } from "@/features/inventory/model";

export type StockStatus = "in_stock" | "out_of_stock" | "not_tracked";

/**
 * AKA LOZI stores no minimum stock level for an item, so the only stock
 * states the app can honestly show are "in stock" and "out of stock".
 */
export function stockStatus(item: InventoryItemDetails): StockStatus {
  if (!item.isStockTracked) return "not_tracked";
  return /^0+(\.0+)?$/.test(item.currentBalance) ? "out_of_stock" : "in_stock";
}

export const STOCK_STATUS_PRESENTATION: Record<StockStatus, { label: string; tone: BadgeTone }> = {
  in_stock: { label: "In stock", tone: "success" },
  out_of_stock: { label: "Out of stock", tone: "danger" },
  not_tracked: { label: "Not tracked", tone: "neutral" },
};

export const MOVEMENT_LABELS: Record<string, string> = {
  goods_receipt: "Goods received",
  opening_stock: "Opening stock",
  adjustment_increase: "Adjustment (increase)",
  adjustment_decrease: "Adjustment (decrease)",
  consumption: "Used / issued",
  reversal: "Reversal",
};

export function movementLabel(type: string): string {
  return MOVEMENT_LABELS[type] ?? type.replace(/_/g, " ");
}

export type MovementGroup = "received" | "used" | "adjusted" | "other";

export function movementGroup(type: string): MovementGroup {
  if (type === "goods_receipt" || type === "opening_stock") return "received";
  if (type === "consumption") return "used";
  if (type === "adjustment_increase" || type === "adjustment_decrease") return "adjusted";
  return "other";
}

export const CONSUMPTION_PURPOSES = [
  { id: "internal_use", label: "Internal use" },
  { id: "raw_material_production", label: "Used in production" },
  { id: "operating_expense", label: "Operating expense" },
  { id: "damaged_or_spoiled", label: "Damaged or spoiled" },
] as const;
export type ConsumptionPurpose = (typeof CONSUMPTION_PURPOSES)[number]["id"];

/** "+12.5" / "-3" for a signed quantity string. */
export function formatSignedQuantity(value: string): string {
  const negative = value.startsWith("-");
  const abs = value.replace(/^-/, "");
  const trimmed = abs.includes(".") ? abs.replace(/0+$/, "").replace(/\.$/, "") : abs;
  return `${negative ? "-" : "+"}${trimmed}`;
}
