import assert from "node:assert/strict";
import test from "node:test";
import {
  classifyPersonalPayment,
  createEqualExpenseAllocations,
} from "../expense-accounting-rules.ts";
import {
  calculateJournalTotals,
  normalizeJournalLines,
  reverseJournalLinesByAmount,
} from "../ledger-rules.ts";

test("equal allocations snapshot the 900 ETB expense across three founders", () => {
  const allocations = createEqualExpenseAllocations("900.00", [
    "founder-a",
    "founder-b",
    "founder-c",
  ]);
  assert.deepEqual(
    allocations.map((allocation) => allocation.allocationAmount),
    ["300.00", "300.00", "300.00"],
  );
  assert.deepEqual(
    allocations.map((allocation) => allocation.allocationOrder),
    [1, 2, 3],
  );
});

test("equal allocation remainder is preserved in minor units", () => {
  const allocations = createEqualExpenseAllocations("0.02", [
    "founder-a",
    "founder-b",
    "founder-c",
  ]);
  assert.deepEqual(
    allocations.map((allocation) => allocation.allocationAmount),
    ["0.01", "0.01", "0.00"],
  );
});

test("personal funding capitalizes only the founder's allocated share", () => {
  assert.deepEqual(
    classifyPersonalPayment("personal_funds", "900.00", "300.00", "0.00"),
    {
      capitalContribution: "300.00",
      reimbursementPayable: "600.00",
      founderLoanPayable: "0.00",
    },
  );
  assert.deepEqual(
    classifyPersonalPayment("personal_funds", "250.00", "300.00", "100.00"),
    {
      capitalContribution: "200.00",
      reimbursementPayable: "50.00",
      founderLoanPayable: "0.00",
    },
  );
});

test("founder loan and explicit capital treatments remain separate", () => {
  assert.deepEqual(
    classifyPersonalPayment("founder_loan", "100.25", "300.00", "0.00"),
    {
      capitalContribution: "0.00",
      reimbursementPayable: "0.00",
      founderLoanPayable: "100.25",
    },
  );
  assert.deepEqual(
    classifyPersonalPayment(
      "capital_contribution",
      "100.25",
      "300.00",
      "0.00",
    ),
    {
      capitalContribution: "100.25",
      reimbursementPayable: "0.00",
      founderLoanPayable: "0.00",
    },
  );
});

test("partial reversals unwind payment credits in reverse allocation order", () => {
  const lines = normalizeJournalLines([
    {
      accountId: "clearing",
      debitAmount: "900.00",
      creditAmount: "0.00",
      sourceExpenseId: "expense-a",
    },
    {
      accountId: "capital",
      debitAmount: "0.00",
      creditAmount: "300.00",
      founderUserId: "founder-a",
      sourceExpenseId: "expense-a",
    },
    {
      accountId: "payable",
      debitAmount: "0.00",
      creditAmount: "600.00",
      founderUserId: "founder-a",
      sourceExpenseId: "expense-a",
    },
  ]);
  const firstReverse = reverseJournalLinesByAmount(
    lines,
    "0.00",
    "50.00",
  );
  assert.deepEqual(
    firstReverse.map((line) => [line.accountId, line.debitAmount, line.creditAmount]),
    [
      ["clearing", "0.00", "50.00"],
      ["payable", "50.00", "0.00"],
    ],
  );
  const laterReverse = reverseJournalLinesByAmount(
    lines,
    "600.00",
    "50.00",
  );
  assert.deepEqual(
    laterReverse.map((line) => [line.accountId, line.debitAmount, line.creditAmount]),
    [
      ["clearing", "0.00", "50.00"],
      ["capital", "50.00", "0.00"],
    ],
  );
  assert.deepEqual(calculateJournalTotals(firstReverse), {
    debitTotal: "50.00",
    creditTotal: "50.00",
  });
  assert.deepEqual(calculateJournalTotals(laterReverse), {
    debitTotal: "50.00",
    creditTotal: "50.00",
  });
});
