import assert from "node:assert/strict";
import test from "node:test";
import {
  calculateExpenseLineTotal,
  formatScaledBigIntToDecimal,
  parseDecimalToScaledBigInt,
  sumMonetaryAmounts,
} from "../money.ts";

test("parseDecimalToScaledBigInt and formatScaledBigIntToDecimal avoid floating-point drift", () => {
  const a = parseDecimalToScaledBigInt("0.10", 2);
  const b = parseDecimalToScaledBigInt("0.20", 2);
  assert.equal(formatScaledBigIntToDecimal(a + b, 2), "0.30");
});

test("calculateExpenseLineTotal computes exact decimal-safe line totals", () => {
  assert.equal(calculateExpenseLineTotal("3", "300.00"), "900.00");
  assert.equal(calculateExpenseLineTotal("2.500", "19.99"), "49.98");
  assert.equal(calculateExpenseLineTotal("1.005", "10.00"), "10.05");
});

test("calculateExpenseLineTotal rejects zero/negative quantities and negative unit costs", () => {
  assert.throws(() => calculateExpenseLineTotal("0", "10.00"));
  assert.throws(() => calculateExpenseLineTotal("-1", "10.00"));
  assert.throws(() => calculateExpenseLineTotal("1", "-0.01"));
  assert.throws(() => calculateExpenseLineTotal("1.1234", "10.00"));
});

test("sumMonetaryAmounts sums ETB strings exactly", () => {
  assert.equal(
    sumMonetaryAmounts(["300.00", "300.00", "300.00", "0.01"]),
    "900.01",
  );
});
