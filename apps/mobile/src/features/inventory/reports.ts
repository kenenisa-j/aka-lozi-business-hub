import { compareQuantity, sumAmounts } from "@/features/procurement/api";
import type { ProcurementCategory } from "@/features/procurement/model";
import type { InventoryItemDetails, MovementWithItem } from "@/features/inventory/model";
import { movementGroup, stockStatus } from "@/features/inventory/presentation";

const SCALE = BigInt(1000);

function toMilli(value: string): bigint {
  const negative = value.startsWith("-");
  const [whole = "0", frac = ""] = value.replace(/^-/, "").split(".");
  const milli = BigInt(whole || "0") * SCALE + BigInt(frac.padEnd(3, "0").slice(0, 3) || "0");
  return negative ? -milli : milli;
}

function fromMilli(value: bigint): string {
  const negative = value < BigInt(0);
  const abs = negative ? -value : value;
  const frac = (abs % SCALE).toString().padStart(3, "0");
  return `${negative ? "-" : ""}${(abs / SCALE).toString()}.${frac}`;
}

export function sumQuantities(values: readonly string[]): string {
  return fromMilli(values.reduce((acc, v) => acc + toMilli(v), BigInt(0)));
}

export interface StockSummary {
  itemCount: number;
  trackedCount: number;
  outOfStockCount: number;
  /** Total quantity is only meaningful when all items share a unit. */
  totalQuantity: { value: string; unit: string } | null;
  totalValue: string;
}

export function summarizeStock(items: readonly InventoryItemDetails[]): StockSummary {
  const units = new Set(items.map((i) => i.baseUnit));
  const only = items.length > 0 && units.size === 1 ? items[0]!.baseUnit : null;
  return {
    itemCount: items.length,
    trackedCount: items.filter((i) => i.isStockTracked).length,
    outOfStockCount: items.filter((i) => stockStatus(i) === "out_of_stock").length,
    totalQuantity: only
      ? { value: sumQuantities(items.map((i) => i.currentBalance)), unit: only }
      : null,
    totalValue: sumAmounts(items.map((i) => i.totalValuedCost)),
  };
}

export interface CategoryRow {
  category: ProcurementCategory;
  itemCount: number;
  value: string;
  outOfStock: number;
}

export function summarizeByCategory(items: readonly InventoryItemDetails[]): CategoryRow[] {
  const map = new Map<ProcurementCategory, InventoryItemDetails[]>();
  for (const item of items) map.set(item.category, [...(map.get(item.category) ?? []), item]);
  return [...map.entries()]
    .map(([category, rows]) => ({
      category,
      itemCount: rows.length,
      value: sumAmounts(rows.map((r) => r.totalValuedCost)),
      outOfStock: rows.filter((r) => stockStatus(r) === "out_of_stock").length,
    }))
    .sort((a, b) => compareQuantity(b.value, a.value));
}

export interface MovementSummary {
  receivedCount: number;
  usedCount: number;
  adjustedCount: number;
  /** Money recognised on stock coming in / going out (only where the backend recorded a cost). */
  receivedValue: string;
  usedValue: string;
}

/** Movements in [from, to] (YYYY-MM-DD, inclusive; empty = unbounded). */
export function filterMovementsByDate(
  movements: readonly MovementWithItem[],
  from: string,
  to: string,
): MovementWithItem[] {
  return movements.filter((m) => {
    const day = m.createdAt.slice(0, 10);
    return (!from || day >= from) && (!to || day <= to);
  });
}

export function summarizeMovements(movements: readonly MovementWithItem[]): MovementSummary {
  const received = movements.filter((m) => movementGroup(m.movementType) === "received");
  const used = movements.filter((m) => movementGroup(m.movementType) === "used");
  const costOf = (rows: readonly MovementWithItem[]) =>
    sumAmounts(rows.flatMap((m) => (m.totalCost ? [m.totalCost] : [])));
  return {
    receivedCount: received.length,
    usedCount: used.length,
    adjustedCount: movements.filter((m) => movementGroup(m.movementType) === "adjusted").length,
    receivedValue: costOf(received),
    usedValue: costOf(used),
  };
}
