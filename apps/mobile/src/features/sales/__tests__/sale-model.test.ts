import type { OutboxEntry } from "@/offline/outbox";
import type { SellableProduct } from "@/features/sales/model";
import {
  availableToSell,
  buildHistory,
  buildSaleBody,
  buildSaleCall,
  cartIssues,
  cartTotal,
  parseSaleDetail,
  parseSales,
  parseTodaySummary,
  queuedSale,
  reservedOnPhone,
  setCartQuantity,
  syncStateOf,
  unconfirmedTotals,
} from "@/features/sales/sale-model";

const product = (over: Partial<SellableProduct> = {}): SellableProduct => ({
  id: "p1",
  inventoryItemId: "i1",
  name: "Peanut butter",
  sizeLabel: "250g",
  unitLabel: "jar",
  isActive: true,
  price: "150.00",
  currency: "ETB",
  stockOnHand: "10.000",
  ...over,
});

const entryFor = (clientSaleId: string, qty: number, status: OutboxEntry["status"] = "pending"): OutboxEntry => {
  const body = buildSaleBody({
    clientSaleId,
    paymentMethod: "cash",
    soldAt: new Date("2026-12-19T10:00:00Z"),
    cart: [{ productId: "p1", quantity: qty }],
    products: [product()],
  });
  const { call, display } = buildSaleCall("biz", body, qty, "0.00");
  return {
    id: `ob_${clientSaleId}`,
    createdAt: 0,
    status,
    attempts: 0,
    lastAttemptAt: null,
    message: status === "conflict" ? "Only 1 of Peanut butter 250g in stock." : null,
    ...display,
    operation: { kind: "api.call", ...call },
  };
};

describe("cart and totals", () => {
  it("adds, changes and removes lines", () => {
    let cart = setCartQuantity([], "p1", 2);
    cart = setCartQuantity(cart, "p2", 1);
    cart = setCartQuantity(cart, "p1", 3);
    expect(cart).toEqual([
      { productId: "p1", quantity: 3 },
      { productId: "p2", quantity: 1 },
    ]);
    expect(setCartQuantity(cart, "p1", 0)).toEqual([{ productId: "p2", quantity: 1 }]);
  });

  it("totals exactly, in cents", () => {
    const products = [product(), product({ id: "p2", price: "99.99" })];
    expect(cartTotal([{ productId: "p1", quantity: 2 }, { productId: "p2", quantity: 3 }], products)).toBe("599.97");
    expect(cartTotal([], products)).toBe("0.00");
  });

  it("sends the price the operator saw, never a changed one", () => {
    const body = buildSaleBody({
      clientSaleId: "c1",
      paymentMethod: "mobile_money",
      soldAt: new Date("2026-12-19T10:00:00Z"),
      cart: [{ productId: "p1", quantity: 2 }],
      products: [product({ price: "155.50" })],
    });
    expect(body.lines).toEqual([{ productId: "p1", quantity: "2", unitPrice: "155.50" }]);
    expect(body.paymentMethod).toBe("mobile_money");
    expect(body.soldAt).toBe("2026-12-19T10:00:00.000Z");
  });
});

describe("stock on the phone", () => {
  it("counts jars already promised in sales waiting to be sent", () => {
    const entries = [entryFor("a", 3), entryFor("b", 2, "conflict")];
    expect(reservedOnPhone(entries, "p1")).toBe(3); // a conflict is not promised stock
    expect(availableToSell(product(), entries)).toBe(7);
  });

  it("blocks overselling when online and only warns nothing when offline", () => {
    const entries = [entryFor("a", 8)];
    const cart = [{ productId: "p1", quantity: 3 }];
    expect(cartIssues(cart, [product()], entries, true)[0]?.message).toMatch(/Only 2/);
    expect(cartIssues(cart, [product()], entries, false)).toEqual([]);
    expect(cartIssues([{ productId: "p1", quantity: 1 }], [product({ stockOnHand: "0.000" })], [], true)[0]?.message).toMatch(
      /out of stock/,
    );
  });

  it("refuses empty carts, missing prices and retired products", () => {
    expect(cartIssues([], [product()], [], true)[0]?.message).toMatch(/at least one/);
    expect(cartIssues([{ productId: "p1", quantity: 1 }], [product({ price: null })], [], true)[0]?.message).toMatch(/no price/);
    expect(cartIssues([{ productId: "p1", quantity: 1 }], [product({ isActive: false })], [], true)[0]?.message).toMatch(
      /no longer/,
    );
  });
});

describe("sales waiting on the phone", () => {
  it("reads a queued sale back with its total", () => {
    const q = queuedSale(entryFor("a", 2));
    expect(q).toMatchObject({ clientSaleId: "a", totalAmount: "300.00", status: "pending" });
    expect(queuedSale({ ...entryFor("a", 2), operation: { kind: "api.call", businessId: "b", method: "POST", path: "/x", body: {}, idempotencyKey: null, tag: "other", refId: null } })).toBeNull();
  });

  it("labels each state honestly", () => {
    expect(syncStateOf("pending")).toBe("waiting");
    expect(syncStateOf("syncing")).toBe("waiting");
    expect(syncStateOf("conflict")).toBe("needs_attention");
    expect(syncStateOf("failed")).toBe("not_sent");
  });

  it("never counts a sale twice once the server has accepted it", () => {
    const confirmed = parseSales({
      sales: [
        {
          id: "s1", saleRef: "S-00001", clientSaleId: "a", paymentMethod: "cash", totalAmount: "300.00",
          status: "confirmed", soldAt: "2026-12-19T10:00:00.000Z", recordedAt: "2026-12-19T10:00:05.000Z",
          lines: [{ productId: "p1", productName: "Peanut butter", sizeLabel: "250g", quantity: "2.000", unitPrice: "150.00", lineTotal: "300.00" }],
        },
      ],
    });
    const entries = [entryFor("a", 2), entryFor("b", 1)];
    const history = buildHistory(confirmed, entries);
    expect(history.map((h) => h.key).sort()).toEqual(["local-b", "s1"]);
    expect(history.filter((h) => h.kind === "queued")).toHaveLength(1);
    expect(unconfirmedTotals(entries, new Set(["a"]))).toEqual({ count: 1, amount: "150.00", needAttention: 0 });
  });

  it("keeps a conflicted sale visible and flagged", () => {
    const totals = unconfirmedTotals([entryFor("a", 2, "conflict"), entryFor("b", 1, "failed")]);
    expect(totals).toEqual({ count: 2, amount: "450.00", needAttention: 2 });
    expect(buildHistory([], [entryFor("a", 2, "conflict")])[0]).toMatchObject({ kind: "queued" });
  });
});

describe("server answers", () => {
  it("reads a sale, today's totals, and rejects junk", () => {
    expect(parseSaleDetail({ sale: { id: "s", clientSaleId: "c", totalAmount: "10.00", soldAt: "2026-12-19T10:00:00Z", lines: [] } }).saleRef).toBe("Sale");
    expect(() => parseSaleDetail({})).toThrow();
    expect(() => parseSales({})).toThrow();
    expect(parseTodaySummary({ date: "2026-12-19", salesCount: 2, totalAmount: "500.00", byPaymentMethod: [{ paymentMethod: "cash", salesCount: 2, totalAmount: "500.00" }, { nope: 1 }] }).byPaymentMethod).toHaveLength(1);
  });
});
