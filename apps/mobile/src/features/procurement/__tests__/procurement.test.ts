import {
  compareQuantity,
  composeNotes,
  hasErrors,
  isPositiveQuantity,
  lineEstimate,
  purchaseOrderBody,
  remainingQuantity,
  splitNotes,
  sumAmounts,
  validatePurchaseRequest,
  type PurchaseRequestDraft,
} from "@/features/procurement/api";
import {
  parsePurchaseOrderDetails,
  parsePurchaseOrderList,
  parseSupplierHistory,
} from "@/features/procurement/parsers";
import {
  defaultLedgerAccount,
  formatQuantity,
  usableLedgerAccounts,
} from "@/features/procurement/presentation";
import type { LedgerAccountOption } from "@/features/procurement/model";

const draft = (over: Partial<PurchaseRequestDraft> = {}): PurchaseRequestDraft => ({
  title: "Peanuts for January",
  reason: "Production run",
  requiredDate: "",
  notes: "",
  supplierId: "s1",
  supplierName: "Addis Farm",
  lines: [
    {
      key: "l1",
      description: "Raw peanuts",
      category: "peanuts",
      quantity: "100",
      unit: "kg",
      unitPrice: "120.50",
      ledgerAccountId: "acc-inv",
    },
  ],
  ...over,
});

const accounts: LedgerAccountOption[] = [
  { id: "cash", code: "1000", name: "Cash", accountType: "asset", systemKey: "cash_on_hand", isActive: true },
  { id: "inv", code: "1200", name: "Inventory", accountType: "asset", systemKey: "inventory", isActive: true },
  { id: "cogs", code: "5000", name: "COGS", accountType: "expense", systemKey: "cost_of_goods_sold", isActive: true },
  { id: "opex", code: "5100", name: "Opex", accountType: "expense", systemKey: "operating_expenses", isActive: true },
  { id: "sal", code: "5200", name: "Salaries", accountType: "expense", systemKey: "founder_salary_expense", isActive: true },
];

const poRow = (over: Record<string, unknown> = {}) => ({
  id: "po1",
  supplierId: "s1",
  orderNumber: "PO-ABCD1234",
  status: "pending_approval",
  orderDate: "2026-12-18",
  expectedDate: null,
  currency: "ETB",
  subtotal: "12050.00",
  discountAmount: "0.00",
  taxAmount: "0.00",
  totalAmount: "12050.00",
  notes: "Title: Peanuts\nReason: Production",
  createdByUserId: "u1",
  approvedAt: null,
  createdAt: "2026-12-18T08:00:00.000Z",
  updatedAt: "2026-12-18T08:00:00.000Z",
  ...over,
});

describe("procurement amounts", () => {
  it("multiplies quantity and price exactly, rounding to cents", () => {
    expect(lineEstimate("100", "120.50")).toBe("12050.00");
    expect(lineEstimate("0.333", "10.00")).toBe("3.33");
    expect(lineEstimate("0.335", "10.00")).toBe("3.35");
    expect(lineEstimate("1.2345", "1")).toBeNull();
    expect(sumAmounts(["0.10", "0.20"])).toBe("0.30");
  });

  it("compares and subtracts quantities without floating point", () => {
    expect(isPositiveQuantity("0.001")).toBe(true);
    expect(isPositiveQuantity("0")).toBe(false);
    expect(compareQuantity("10.000", "10")).toBe(0);
    expect(compareQuantity("10.001", "10")).toBe(1);
    expect(remainingQuantity("10", "3.5")).toBe("6.500");
    expect(remainingQuantity("3", "5")).toBe("0.000");
    expect(formatQuantity("6.500")).toBe("6.5");
    expect(formatQuantity("3.000")).toBe("3");
  });
});

describe("purchase request form", () => {
  it("accepts a complete request", () => {
    expect(hasErrors(validatePurchaseRequest(draft(), "2026-12-18"))).toBe(false);
  });

  it("requires title, reason and valid lines (the supplier is optional)", () => {
    const errors = validatePurchaseRequest(
      draft({
        title: " ",
        reason: "",
        supplierId: null,
        lines: [{ ...draft().lines[0]!, quantity: "0" }],
      }),
      "2026-12-18",
    );
    expect(errors.title).toBeTruthy();
    expect(errors.reason).toBeTruthy();
    expect(errors.supplier).toBeUndefined();
    expect(errors.lineErrors?.l1).toMatch(/quantity/);
  });

  it("rejects a past or malformed required date", () => {
    expect(validatePurchaseRequest(draft({ requiredDate: "2026-12-01" }), "2026-12-18").requiredDate).toBeTruthy();
    expect(validatePurchaseRequest(draft({ requiredDate: "18/12/2026" }), "2026-12-18").requiredDate).toBeTruthy();
  });

  it("keeps title and reason in the order notes and reads them back", () => {
    const notes = composeNotes(draft({ notes: "Call before delivery" }));
    expect(splitNotes(notes)).toEqual({
      title: "Peanuts for January",
      reason: "Production run",
      notes: "Call before delivery",
    });
    expect(splitNotes("plain note")).toEqual({ title: null, reason: null, notes: "plain note" });
  });

  it("builds the backend body with the order date and required date", () => {
    const body = purchaseOrderBody(draft({ requiredDate: "2026-12-30" }), "2026-12-18");
    expect(body).toMatchObject({
      supplierId: "s1",
      orderDate: "2026-12-18",
      expectedDate: "2026-12-30",
      items: [{ category: "peanuts", quantity: "100", unit: "kg", unitPrice: "120.50", ledgerAccountId: "acc-inv" }],
    });
  });
});

describe("booking accounts", () => {
  it("offers only stock and expense accounts, never money accounts", () => {
    expect(usableLedgerAccounts(accounts).map((a) => a.id)).toEqual(["inv", "cogs", "opex"]);
  });
  it("defaults stock goods to Inventory and supplies to Operating expenses", () => {
    expect(defaultLedgerAccount("peanuts", accounts)?.id).toBe("inv");
    expect(defaultLedgerAccount("production_equipment", accounts)?.id).toBe("opex");
  });
});

describe("procurement parsers", () => {
  it("parses the purchase order list", () => {
    const rows = parsePurchaseOrderList({
      purchaseOrders: [{ purchaseOrder: poRow(), supplierName: "Addis Farm" }],
    });
    expect(rows[0]).toMatchObject({ supplierName: "Addis Farm", purchaseOrder: { status: "pending_approval" } });
  });

  it("rejects an unknown status instead of guessing", () => {
    expect(() =>
      parsePurchaseOrderList({ purchaseOrders: [{ purchaseOrder: poRow({ status: "shipped" }) }] }),
    ).toThrow();
  });

  it("parses details with items in line order and founder decisions", () => {
    const details = parsePurchaseOrderDetails({
      purchaseOrder: poRow(),
      items: [
        { id: "i2", lineNumber: 2, category: "labels", inventoryItemId: null, ledgerAccountId: "a", description: "Labels", quantity: "500.000", unit: "pcs", unitPrice: "1.00", discountAmount: "0.00", taxAmount: "0.00", lineTotal: "500.00" },
        { id: "i1", lineNumber: 1, category: "peanuts", inventoryItemId: null, ledgerAccountId: "a", description: "Peanuts", quantity: "100.000", unit: "kg", unitPrice: "115.50", discountAmount: "0.00", taxAmount: "0.00", lineTotal: "11550.00" },
      ],
      approvals: [{ id: "ap1", founderUserId: "u1", decision: "approved", comment: null, decidedAt: "2026-12-18T09:00:00Z" }],
    });
    expect(details.items.map((i) => i.id)).toEqual(["i1", "i2"]);
    expect(details.approvals[0]?.decision).toBe("approved");
  });

  it("reads delivery records from a supplier's history", () => {
    const history = parseSupplierHistory({
      history: {
        supplier: { id: "s1", name: "Addis Farm", status: "active" },
        purchaseOrders: [poRow({ status: "partially_received" })],
        goodsReceipts: [
          { receipt: { id: "r1", purchaseOrderId: "po1", receiptDate: "2026-12-18", receivedByUserId: "u2" }, orderNumber: "PO-ABCD1234" },
        ],
      },
    });
    expect(history.goodsReceipts).toEqual([
      expect.objectContaining({ id: "r1", purchaseOrderId: "po1", orderNumber: "PO-ABCD1234" }),
    ]);
  });
});
