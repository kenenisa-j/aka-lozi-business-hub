import assert from "node:assert/strict";
import test from "node:test";
import {
  addisDate,
  assertSoldAt,
  averageCostMinor,
  formatMinor,
  lineTotalMinor,
  normalizeSale,
  parseMoneyMinor,
  parseQuantityMilli,
  priceAt,
  saleRequestHash,
} from "../sale-math.ts";

const P1 = "11111111-1111-4111-8111-111111111111";
const P2 = "22222222-2222-4222-8222-222222222222";

test("quantity and money parsing is strict", () => {
  assert.equal(parseQuantityMilli("2"), 2000n);
  assert.equal(parseQuantityMilli("0.5"), 500n);
  for (const bad of ["0", "-1", "abc", "1.2345", "", "1e3"]) assert.throws(() => parseQuantityMilli(bad), /Conflict/);
  assert.equal(parseMoneyMinor("100", "x"), 10000n);
  assert.equal(parseMoneyMinor("12.5", "x"), 1250n);
  assert.throws(() => parseMoneyMinor("1.234", "x"), /Conflict/);
});

test("line totals round to the cent", () => {
  assert.equal(lineTotalMinor(2000n, 10000n), 20000n);
  assert.equal(lineTotalMinor(333n, 1000n), 333n); // 0.333 x 10.00 = 3.33
  assert.equal(formatMinor(lineTotalMinor(1500n, 3333n)), "49.995".slice(0, 0) + "50.00");
});

test("a sale needs lines, a method, positive prices and no repeated product", () => {
  const ok = normalizeSale({ clientSaleId: "x", paymentMethod: "cash", soldAt: new Date(), lines: [{ productId: P1, quantity: "2", unitPrice: "100" }, { productId: P2, quantity: "1", unitPrice: "50.50" }] });
  assert.equal(formatMinor(ok.totalMinor), "250.50");
  assert.throws(() => normalizeSale({ clientSaleId: "x", paymentMethod: "cash", soldAt: new Date(), lines: [] }), /at least one/);
  assert.throws(() => normalizeSale({ clientSaleId: "x", paymentMethod: "card", soldAt: new Date(), lines: [{ productId: P1, quantity: "1", unitPrice: "1" }] }), /cash, bank/);
  assert.throws(() => normalizeSale({ clientSaleId: "x", paymentMethod: "cash", soldAt: new Date(), lines: [{ productId: P1, quantity: "1", unitPrice: "0" }] }), /above zero/);
  assert.throws(() => normalizeSale({ clientSaleId: "x", paymentMethod: "cash", soldAt: new Date(), lines: [{ productId: P1, quantity: "1", unitPrice: "1" }, { productId: P1, quantity: "1", unitPrice: "1" }] }), /only once/);
});

test("cost is never invented", () => {
  assert.equal(averageCostMinor(0n, 5000n, 1000n), null); // no recorded value
  assert.equal(averageCostMinor(40000n, 0n, 1000n), null); // no stock
  const c = averageCostMinor(40000n, 10000n, 2000n); // 400.00 over 10 units, sell 2
  assert.equal(formatMinor(c.totalMinor), "80.00");
});

test("a retry hashes the same; a changed sale does not", () => {
  const a = [{ productId: P1, quantityMilli: 2000n, priceMinor: 10000n }, { productId: P2, quantityMilli: 1000n, priceMinor: 5000n }];
  const h1 = saleRequestHash("u", "cash", "t", a);
  assert.equal(h1, saleRequestHash("u", "cash", "t", [...a].reverse()));
  assert.notEqual(h1, saleRequestHash("u", "cash", "t", [{ ...a[0], quantityMilli: 3000n }, a[1]]));
  assert.notEqual(h1, saleRequestHash("u", "bank_transfer", "t", a));
});

test("price used is the one in force when the sale was made", () => {
  const rows = [
    { price: "100.00", effectiveFrom: new Date("2026-01-01T00:00:00Z") },
    { price: "120.00", effectiveFrom: new Date("2026-06-01T00:00:00Z") },
  ];
  assert.equal(priceAt(rows, new Date("2026-03-01T00:00:00Z")).price, "100.00");
  assert.equal(priceAt(rows, new Date("2026-07-01T00:00:00Z")).price, "120.00");
  assert.equal(priceAt(rows, new Date("2025-01-01T00:00:00Z")), null);
});

test("sale time limits and Addis date", () => {
  const now = new Date("2026-12-19T12:00:00Z");
  assert.doesNotThrow(() => assertSoldAt(new Date("2026-12-18T12:00:00Z"), now));
  assert.throws(() => assertSoldAt(new Date("2026-12-20T12:00:00Z"), now), /future/);
  assert.throws(() => assertSoldAt(new Date("2026-01-01T12:00:00Z"), now), /too old/);
  assert.equal(addisDate(new Date("2026-12-19T22:30:00Z")), "2026-12-20"); // already tomorrow in Addis
});
