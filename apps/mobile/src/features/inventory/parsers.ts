import type { ProcurementCategory } from "@/features/procurement/model";
import type { InventoryItem, InventoryItemDetails, StockMovement } from "@/features/inventory/model";

type Rec = Record<string, unknown>;

function invalid(what: string): Error {
  const error = new Error(`AKA LOZI sent an unexpected ${what} response.`);
  error.name = "InvalidPayloadError";
  return error;
}
const isRecord = (v: unknown): v is Rec => typeof v === "object" && v !== null && !Array.isArray(v);
const str = (r: Rec, k: string, what: string): string => {
  const v = r[k];
  if (typeof v !== "string") throw invalid(what);
  return v;
};
const optStr = (r: Rec, k: string): string | null =>
  typeof r[k] === "string" ? (r[k] as string) : null;
const dec = (r: Rec, k: string, what: string): string => {
  const v = r[k];
  if (typeof v === "string" && /^-?\d+(\.\d+)?$/.test(v)) return v;
  if (typeof v === "number" && Number.isFinite(v)) return String(v);
  throw invalid(what);
};
const optDec = (r: Rec, k: string): string | null => {
  const v = r[k];
  if (typeof v === "string" && /^-?\d+(\.\d+)?$/.test(v)) return v;
  if (typeof v === "number" && Number.isFinite(v)) return String(v);
  return null;
};

export function parseInventoryItem(value: unknown): InventoryItem {
  if (!isRecord(value)) throw invalid("inventory item");
  const category = str(value, "category", "inventory item") as ProcurementCategory;
  return {
    id: str(value, "id", "inventory item"),
    itemCode: str(value, "itemCode", "inventory item"),
    name: str(value, "name", "inventory item"),
    description: optStr(value, "description"),
    category,
    baseUnit: str(value, "baseUnit", "inventory item"),
    isActive: value.isActive !== false,
    isStockTracked: value.isStockTracked !== false,
  };
}

export function parseInventoryItemList(payload: unknown): InventoryItem[] {
  if (!isRecord(payload) || !Array.isArray(payload.items)) throw invalid("inventory list");
  return payload.items.map(parseInventoryItem);
}

export function parseInventoryItemDetails(payload: unknown): InventoryItemDetails {
  if (!isRecord(payload) || !isRecord(payload.item)) throw invalid("inventory item");
  const value = payload.item;
  const count = value.movementCount;
  return {
    ...parseInventoryItem(value),
    currentBalance: dec(value, "currentBalance", "inventory item"),
    totalValuedCost: dec(value, "totalValuedCost", "inventory item"),
    movementCount: typeof count === "number" ? count : 0,
  };
}

function parseMovement(value: unknown): StockMovement {
  if (!isRecord(value)) throw invalid("stock movement");
  return {
    id: str(value, "id", "stock movement"),
    inventoryItemId: str(value, "inventoryItemId", "stock movement"),
    sourceType: optStr(value, "sourceType") ?? "",
    movementType: str(value, "movementType", "stock movement"),
    quantityDelta: dec(value, "quantityDelta", "stock movement"),
    unit: str(value, "unit", "stock movement"),
    reason: optStr(value, "reason"),
    reference: optStr(value, "reference"),
    unitCost: optDec(value, "unitCost"),
    totalCost: optDec(value, "totalCost"),
    balanceBefore: optDec(value, "balanceBefore"),
    balanceAfter: optDec(value, "balanceAfter"),
    createdByUserId: optStr(value, "createdByUserId") ?? "",
    createdAt: str(value, "createdAt", "stock movement"),
  };
}

export function parseStockMovements(payload: unknown): {
  movements: StockMovement[];
  totalCount: number;
} {
  if (!isRecord(payload) || !Array.isArray(payload.movements)) throw invalid("stock movements");
  const total = isRecord(payload.pagination) ? payload.pagination.totalCount : null;
  return {
    movements: payload.movements.map(parseMovement),
    totalCount: typeof total === "number" ? total : payload.movements.length,
  };
}
