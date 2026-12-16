import assert from "node:assert/strict";
import test from "node:test";
import {
  buildFounderFinanceJournalLines,
  financialAccountRequired,
  founderRequiredForTransaction,
  getOutstandingAmountMinor,
  relatedTransactionRequired,
} from "../founder-finance-rules.ts";
import {
  calculateJournalTotals,
  normalizeJournalLines,
} from "../ledger-rules.ts";

const founderId = "11111111-1111-4111-8111-111111111111";
const financialAccountId = "22222222-2222-4222-8222-222222222222";
const accounts = {
  businessLoansPayable: "business-loan",
  founderAdvancesReceivable: "founder-advance",
  founderCapitalContributions: "capital",
  founderDistributions: "distribution",
  founderLoansPayable: "founder-loan",
  founderSalaryExpense: "salary-expense",
  founderSalaryPayable: "salary-payable",
  founderWithdrawals: "withdrawal",
};

test("capital contributions use exact ETB amounts and preserve founder attribution", () => {
  const lines = normalizeJournalLines(
    buildFounderFinanceJournalLines(
      {
        transactionType: "capital_contribution",
        amount: "1234.56",
        founderUserId: founderId,
        financialAccountId,
        financialLedgerAccountId: "bank-ledger",
      },
      accounts,
    ),
  );
  assert.deepEqual(calculateJournalTotals(lines), {
    debitTotal: "1234.56",
    creditTotal: "1234.56",
  });
  assert.equal(lines[0].financialAccountId, financialAccountId);
  assert.equal(lines[1].founderUserId, founderId);
  assert.equal(lines[1].accountId, accounts.founderCapitalContributions);
});

test("founder loans, advances, repayments, distributions, and salaries use separate subledgers", () => {
  const cases = [
    ["founder_loan", "founder-loan", "credit"],
    ["founder_loan_repayment", "founder-loan", "debit"],
    ["founder_advance", "founder-advance", "debit"],
    ["founder_advance_repayment", "founder-advance", "credit"],
    ["founder_withdrawal", "withdrawal", "debit"],
    ["profit_distribution", "distribution", "debit"],
    ["founder_salary_accrual", "salary-payable", "credit"],
    ["founder_salary_payment", "salary-payable", "debit"],
  ];

  for (const [transactionType, expectedAccount, expectedSide] of cases) {
    const salaryAccrual = transactionType === "founder_salary_accrual";
    const lines = normalizeJournalLines(
      buildFounderFinanceJournalLines(
        {
          transactionType,
          amount: "900.01",
          founderUserId: founderId,
          financialAccountId: salaryAccrual ? null : financialAccountId,
          financialLedgerAccountId: salaryAccrual ? null : "bank-ledger",
        },
        accounts,
      ),
    );
    assert.deepEqual(calculateJournalTotals(lines), {
      debitTotal: "900.01",
      creditTotal: "900.01",
    });
    const subledgerLine = lines.find((line) => line.accountId === expectedAccount);
    assert.ok(subledgerLine, `${transactionType} uses ${expectedAccount}`);
    assert.equal(subledgerLine.founderUserId, founderId);
    assert.equal(
      expectedSide === "debit"
        ? subledgerLine.debitAmount
        : subledgerLine.creditAmount,
      "900.01",
    );
  }
});

test("business loan transactions stay separate from founder subledgers", () => {
  const receipt = normalizeJournalLines(
    buildFounderFinanceJournalLines(
      {
        transactionType: "business_loan_received",
        amount: "80.05",
        founderUserId: null,
        financialAccountId,
        financialLedgerAccountId: "bank-ledger",
      },
      accounts,
    ),
  );
  assert.equal(receipt[1].accountId, accounts.businessLoansPayable);
  assert.equal(receipt[1].founderUserId, null);

  const repayment = normalizeJournalLines(
    buildFounderFinanceJournalLines(
      {
        transactionType: "business_loan_repayment",
        amount: "80.05",
        founderUserId: null,
        financialAccountId,
        financialLedgerAccountId: "bank-ledger",
      },
      accounts,
    ),
  );
  assert.equal(repayment[0].accountId, accounts.businessLoansPayable);
  assert.equal(repayment[0].debitAmount, "80.05");
  assert.equal(repayment[0].founderUserId, null);
});

test("transaction shape rules distinguish founder, account, and source requirements", () => {
  assert.equal(founderRequiredForTransaction("capital_contribution"), true);
  assert.equal(founderRequiredForTransaction("business_loan_received"), false);
  assert.equal(relatedTransactionRequired("founder_loan_repayment"), true);
  assert.equal(relatedTransactionRequired("founder_loan"), false);
  assert.equal(financialAccountRequired("founder_salary_accrual"), false);
  assert.equal(financialAccountRequired("founder_salary_payment"), true);
  assert.throws(
    () =>
      buildFounderFinanceJournalLines(
        {
          transactionType: "capital_contribution",
          amount: "1.001",
          founderUserId: founderId,
          financialAccountId,
          financialLedgerAccountId: "bank-ledger",
        },
        accounts,
      ),
    /precision/,
  );
  assert.throws(
    () =>
      buildFounderFinanceJournalLines(
        {
          transactionType: "reversal",
          amount: "1.00",
          founderUserId: founderId,
          financialAccountId: null,
          financialLedgerAccountId: null,
        },
        accounts,
      ),
    /compensating journal workflow/,
  );
});

test("settlements use exact minor units and reject overpayment", () => {
  assert.equal(
    getOutstandingAmountMinor("120.00", ["70.10", "20.25"]),
    2965n,
  );
  assert.throws(
    () => getOutstandingAmountMinor("90.00", ["60.00", "30.01"]),
    /exceed their source amount/,
  );
});
