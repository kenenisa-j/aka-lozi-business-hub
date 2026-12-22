import type { ProcurementCategory } from "@/features/procurement/model";

export interface InventoryItem {
  id: string;
  itemCode: string;
  name: string;
  description: string | null;
  category: ProcurementCategory;
  baseUnit: string;
  isActive: boolean;
  isStockTracked: boolean;
}

/** An item with the figures the backend computes from its stock movements. */
export interface InventoryItemDetails extends InventoryItem {
  currentBalance: string; // quantity, 3 decimals
  totalValuedCost: string; // ETB value of stock on hand
  movementCount: number;
}

export type MovementType =
  | "goods_receipt"
  | "opening_stock"
  | "adjustment_increase"
  | "adjustment_decrease"
  | "consumption"
  | "reversal";

export interface StockMovement {
  id: string;
  inventoryItemId: string;
  sourceType: string;
  movementType: MovementType | string;
  quantityDelta: string; // signed
  unit: string;
  reason: string | null;
  reference: string | null;
  unitCost: string | null;
  totalCost: string | null;
  balanceBefore: string | null;
  balanceAfter: string | null;
  createdByUserId: string;
  createdAt: string;
}

/** A movement together with the item it belongs to. */
export interface MovementWithItem extends StockMovement {
  itemName: string;
  itemCode: string;
}
