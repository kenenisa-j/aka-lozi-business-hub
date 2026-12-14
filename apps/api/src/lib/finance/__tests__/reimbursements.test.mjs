import assert from "node:assert/strict";
import test from "node:test";
import {
  calculateReimbursementSummary,
  formatReimbursementSummary,
  splitExpenseEquallyMinor,
} from "../reimbursements.ts";

test("equal expense split produces exact minor units", () => {
  assert.deepEqual(
    splitExpenseEquallyMinor(90000n, 3).map((value) => value.toString()),
    ["30000", "30000", "30000"],
  );
  assert.deepEqual(
    splitExpenseEquallyMinor(100n, 3).map((value) => value.toString()),
    ["34", "33", "33"],
  );
});

test("A personal pays 900 ETB for equal 900 ETB expense", () => {
  const founders = ["A", "B", "C"];
  const paid = new Map([
    ["A", "900.00"],
    ["B", "0.00"],
    ["C", "0.00"],
  ]);
  const summary = formatReimbursementSummary(
    calculateReimbursementSummary("900.00", founders, paid),
  );

  assert.equal(summary.expenseAmount, "900.00");
  assert.equal(summary.totalPersonalPaid, "900.00");
  assert.equal(summary.companyReimbursementObligation, "600.00");
  assert.deepEqual(
    summary.allocations.map((item) => [
      item.userId,
      item.ownShare,
      item.personalPaid,
      item.netPosition,
    ]),
    [
      ["A", "300.00", "900.00", "600.00"],
      ["B", "300.00", "0.00", "-300.00"],
      ["C", "300.00", "0.00", "-300.00"],
    ],
  );
});

test("mixed personal and company payments do not turn company money into reimbursement", () => {
  const paid = new Map([
    ["A", "600.00"],
    ["B", "0.00"],
    ["C", "0.00"],
  ]);
  const summary = formatReimbursementSummary(
    calculateReimbursementSummary(
      "900.00",
      ["A", "B", "C"],
      paid,
    ),
  );

  assert.equal(summary.totalPersonalPaid, "600.00");
  assert.equal(summary.companyReimbursementObligation, "300.00");
});

test("reimbursement helper rejects invalid founder sets and negative personal payments", () => {
  assert.throws(() =>
    calculateReimbursementSummary("900.00", [], new Map()),
  );
  assert.throws(() =>
    calculateReimbursementSummary(
      "900.00",
      ["A", "A", "B"],
      new Map(),
    ),
  );
  assert.throws(() =>
    calculateReimbursementSummary(
      "900.00",
      ["A", "B", "C"],
      new Map([["A", "-1.00"]]),
    ),
  );
});
