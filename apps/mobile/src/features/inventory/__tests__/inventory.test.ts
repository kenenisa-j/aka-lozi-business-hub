import {
  parseInventoryItemDetails,
  parseInventoryItemList,
  parseStockMovements,
} from "@/features/inventory/parsers";
import {
  formatSignedQuantity,
  movementGroup,
  stockStatus,
} from "@/features/inventory/presentation";
import {
  filterMovementsByDate,
  summarizeByCategory,
  summarizeMovements,
  summarizeStock,
  sumQuantities,
} from "@/features/inventory/reports";
import type { InventoryItemDetails, MovementWithItem } from "@/features/inventory/model";

const item = (over: Partial<InventoryItemDetails> = {}): InventoryItemDetails => ({
  id: "i1",
  itemCode: "PNT-001",
  name: "Raw peanuts",
  description: null,
  category: "peanuts",
  baseUnit: "kg",
  isActive: true,
  isStockTracked: true,
  currentBalance: "100.000",
  totalValuedCost: "12000.00",
  movementCount: 2,
  ...over,
});

const move = (over: Partial<MovementWithItem> = {}): MovementWithItem => ({
  id: "m1",
  inventoryItemId: "i1",
  sourceType: "supplier_goods_receipt",
  movementType: "goods_receipt",
  quantityDelta: "50.000",
  unit: "kg",
  reason: null,
  reference: null,
  unitCost: null,
  totalCost: "6000.00",
  balanceBefore: "0.000",
  balanceAfter: "50.000",
  createdByUserId: "u1",
  createdAt: "2026-12-10T08:00:00.000Z",
  itemName: "Raw peanuts",
  itemCode: "PNT-001",
  ...over,
});

describe("inventory parsers", () => {
  it("reads item details with balance and value", () => {
    const parsed = parseInventoryItemDetails({
      item: {
        id: "i1",
        itemCode: "PNT-001",
        name: "Raw peanuts",
        category: "peanuts",
        baseUnit: "kg",
        isActive: true,
        isStockTracked: true,
        currentBalance: "12.500",
        totalValuedCost: "1500.00",
        movementCount: 3,
      },
    });
    expect(parsed).toMatchObject({ currentBalance: "12.500", totalValuedCost: "1500.00", movementCount: 3 });
  });

  it("rejects an item without a balance instead of guessing zero", () => {
    expect(() =>
      parseInventoryItemDetails({
        item: { id: "i1", itemCode: "A", name: "A", category: "peanuts", baseUnit: "kg" },
      }),
    ).toThrow();
  });

  it("accepts a category the founders added themselves", () => {
    const items = parseInventoryItemList({
      items: [{ id: "i1", itemCode: "A", name: "A", category: "cooking_oil", baseUnit: "l" }],
    });
    expect(items[0]?.category).toBe("cooking_oil");
  });

  it("reads movements with signed quantities and the total count", () => {
    const { movements, totalCount } = parseStockMovements({
      movements: [
        {
          id: "m1",
          inventoryItemId: "i1",
          movementType: "consumption",
          quantityDelta: "-4.000",
          unit: "kg",
          balanceBefore: "10.000",
          balanceAfter: "6.000",
          createdByUserId: "u1",
          createdAt: "2026-12-10T08:00:00.000Z",
        },
      ],
      pagination: { limit: 20, offset: 0, totalCount: 7 },
    });
    expect(movements[0]).toMatchObject({ quantityDelta: "-4.000", balanceAfter: "6.000" });
    expect(totalCount).toBe(7);
  });
});

describe("stock status", () => {
  it("only knows in stock / out of stock — there is no minimum level", () => {
    expect(stockStatus(item())).toBe("in_stock");
    expect(stockStatus(item({ currentBalance: "0.000" }))).toBe("out_of_stock");
    expect(stockStatus(item({ isStockTracked: false, currentBalance: "0.000" }))).toBe("not_tracked");
  });
  it("groups movement types and signs quantities", () => {
    expect(movementGroup("goods_receipt")).toBe("received");
    expect(movementGroup("opening_stock")).toBe("received");
    expect(movementGroup("consumption")).toBe("used");
    expect(movementGroup("adjustment_decrease")).toBe("adjusted");
    expect(movementGroup("reversal")).toBe("other");
    expect(formatSignedQuantity("-4.000")).toBe("-4");
    expect(formatSignedQuantity("12.500")).toBe("+12.5");
  });
});

describe("inventory reports", () => {
  it("adds quantities exactly", () => {
    expect(sumQuantities(["0.100", "0.200"])).toBe("0.300");
    expect(sumQuantities(["5.000", "-1.500"])).toBe("3.500");
  });

  it("totals value and flags out-of-stock items", () => {
    const summary = summarizeStock([
      item(),
      item({ id: "i2", name: "Jars", category: "jars_and_lids", currentBalance: "0.000", totalValuedCost: "0.00" }),
    ]);
    expect(summary).toMatchObject({ itemCount: 2, outOfStockCount: 1, totalValue: "12000.00" });
  });

  it("reports a total quantity only when every item shares one unit", () => {
    expect(summarizeStock([item(), item({ id: "i2" })]).totalQuantity).toEqual({ value: "200.000", unit: "kg" });
    expect(summarizeStock([item(), item({ id: "i2", baseUnit: "pcs" })]).totalQuantity).toBeNull();
  });

  it("groups value by category, largest first", () => {
    const rows = summarizeByCategory([
      item({ totalValuedCost: "100.00" }),
      item({ id: "i2", category: "labels", totalValuedCost: "900.00" }),
    ]);
    expect(rows.map((r) => r.category)).toEqual(["labels", "peanuts"]);
  });

  it("filters movements by date and summarises received vs used", () => {
    const rows = [
      move(),
      move({ id: "m2", movementType: "consumption", quantityDelta: "-5.000", totalCost: "600.00", createdAt: "2026-12-12T08:00:00.000Z" }),
      move({ id: "m3", movementType: "adjustment_increase", totalCost: null, createdAt: "2026-11-01T08:00:00.000Z" }),
    ];
    const december = filterMovementsByDate(rows, "2026-12-01", "2026-12-31");
    expect(december.map((m) => m.id)).toEqual(["m1", "m2"]);
    expect(summarizeMovements(december)).toEqual({
      receivedCount: 1,
      usedCount: 1,
      adjustedCount: 0,
      receivedValue: "6000.00",
      usedValue: "600.00",
    });
  });
});
