import assert from "node:assert/strict";
import test from "node:test";
import {
  calculateJournalTotals,
  normalizeJournalLines,
  reverseJournalLines,
} from "../ledger-rules.ts";

const founderId = "11111111-1111-4111-8111-111111111111";

test("journal posting totals use exact ETB minor units", () => {
  const lines = normalizeJournalLines([
    { accountId: "expense", debitAmount: "900.01", creditAmount: "0" },
    { accountId: "payable-a", debitAmount: "0", creditAmount: "600.00" },
    { accountId: "capital", debitAmount: "0", creditAmount: "300.01" },
  ]);

  assert.deepEqual(calculateJournalTotals(lines), {
    debitTotal: "900.01",
    creditTotal: "900.01",
  });
});

test("the approved founder-funded example keeps capital and reimbursement separate", () => {
  const lines = normalizeJournalLines([
    {
      accountId: "operating-expense",
      debitAmount: "900.00",
      creditAmount: "0",
    },
    {
      accountId: "founder-reimbursement-payable",
      debitAmount: "0",
      creditAmount: "600.00",
      founderUserId: founderId,
    },
    {
      accountId: "founder-capital-contributions",
      debitAmount: "0",
      creditAmount: "300.00",
      founderUserId: founderId,
    },
  ]);

  assert.deepEqual(calculateJournalTotals(lines), {
    debitTotal: "900.00",
    creditTotal: "900.00",
  });
  assert.equal(lines[1].founderUserId, founderId);
  assert.equal(lines[2].founderUserId, founderId);
});

test("unbalanced journal entries and entries with fewer than two lines are rejected", () => {
  assert.throws(
    () =>
      normalizeJournalLines([
        { accountId: "expense", debitAmount: "900.00", creditAmount: "0" },
        { accountId: "cash", debitAmount: "0", creditAmount: "899.99" },
      ]),
    /debits must equal credits/,
  );
  assert.throws(
    () =>
      normalizeJournalLines([
        { accountId: "expense", debitAmount: "1.00", creditAmount: "0" },
      ]),
    /at least two lines/,
  );
});

test("journal lines reject negatives, dual-sided amounts, zero amounts, and excess precision", () => {
  for (const [debitAmount, creditAmount] of [
    ["-1.00", "0"],
    ["1.00", "1.00"],
    ["0", "0"],
    ["1.001", "0"],
  ]) {
    assert.throws(() =>
      normalizeJournalLines([
        { accountId: "a", debitAmount, creditAmount },
        { accountId: "b", debitAmount: creditAmount, creditAmount: debitAmount },
      ]),
    );
  }
});

test("a reversal swaps every debit and credit and preserves founder dimensions", () => {
  const original = normalizeJournalLines([
    {
      accountId: "founder-payable",
      debitAmount: "0",
      creditAmount: "600.00",
      founderUserId: founderId,
    },
    {
      accountId: "bank",
      debitAmount: "0",
      creditAmount: "300.00",
      financialAccountId: "22222222-2222-4222-8222-222222222222",
    },
    {
      accountId: "expense",
      debitAmount: "900.00",
      creditAmount: "0",
      expenseCategoryId: "33333333-3333-4333-8333-333333333333",
    },
  ]);
  const reversed = reverseJournalLines(original);

  assert.deepEqual(
    reversed.map(({ accountId, debitAmount, creditAmount }) => ({
      accountId,
      debitAmount,
      creditAmount,
    })),
    [
      { accountId: "founder-payable", debitAmount: "600.00", creditAmount: "0.00" },
      { accountId: "bank", debitAmount: "300.00", creditAmount: "0.00" },
      { accountId: "expense", debitAmount: "0.00", creditAmount: "900.00" },
    ],
  );
  assert.equal(reversed[0].founderUserId, founderId);
  assert.deepEqual(calculateJournalTotals(reversed), {
    debitTotal: "900.00",
    creditTotal: "900.00",
  });
});
