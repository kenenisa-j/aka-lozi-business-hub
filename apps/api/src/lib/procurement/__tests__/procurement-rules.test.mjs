import assert from "node:assert/strict";
import test from "node:test";
import {
  calculateProcurementLineAmounts,
  prorateProcurementAmount,
  subtractProcurementAmounts,
  sumProcurementAmounts,
} from "../procurement-rules.ts";

test("procurement totals apply discounts and tax with exact ETB arithmetic", () => {
  assert.deepEqual(
    calculateProcurementLineAmounts({
      quantity: "2.500",
      unitPrice: "19.99",
      discountAmount: "2.00",
      taxAmount: "1.25",
    }),
    {
      quantity: "2.500",
      unitPrice: "19.99",
      discountAmount: "2.00",
      taxAmount: "1.25",
      subtotal: "49.98",
      totalAmount: "49.23",
    },
  );
});

test("procurement calculations reject excess precision and discounts above subtotal", () => {
  assert.throws(
    () =>
      calculateProcurementLineAmounts({
        quantity: "1.0001",
        unitPrice: "10.00",
        discountAmount: "0",
        taxAmount: "0",
      }),
    /quantity must use up to 3 decimal places/i,
  );
  assert.throws(
    () =>
      calculateProcurementLineAmounts({
        quantity: "1",
        unitPrice: "10.00",
        discountAmount: "10.01",
        taxAmount: "0",
      }),
    /discount cannot exceed/i,
  );
});

test("partial receipts prorate values while the final receipt can take the remainder", () => {
  assert.equal(prorateProcurementAmount("10.00", "0.333", "1.000"), "3.33");
  assert.equal(
    subtractProcurementAmounts("10.00", "3.33", "3.33"),
    "3.34",
  );
});

test("allocations and payment totals are summed without floating-point drift", () => {
  assert.equal(
    sumProcurementAmounts(["0.10", "0.20", "0.30"]),
    "0.60",
  );
  assert.throws(
    () => subtractProcurementAmounts("1.00", "1.01"),
    /exceeds the outstanding balance/i,
  );
});
