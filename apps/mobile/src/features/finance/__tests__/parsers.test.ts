import {
  CONTRIBUTION_TYPES,
  parseDetailedFounderBalances,
  parseFinancialAccountDetail,
  parseFinancialAccountsList,
  parseFounderTransactionDetail,
  parseFounderTransactionsList,
  sumDecimalAmounts,
} from "../parsers";

describe("finance parsers", () => {
  test("parses financial accounts list and detail", () => {
    const accounts = parseFinancialAccountsList({
      accounts: [
        {
          id: "acc-1",
          name: "CBE Business",
          accountType: "bank",
          currency: "ETB",
          openingBalance: "50000.00",
          isActive: true,
        },
      ],
    });
    expect(accounts).toHaveLength(1);
    expect(accounts[0]?.openingBalance).toBe("50000.00");

    const detail = parseFinancialAccountDetail({
      account: {
        id: "acc-1",
        name: "CBE Business",
        accountType: "bank",
        currency: "ETB",
        openingBalance: "50000.00",
        isActive: true,
      },
    });
    expect(detail.name).toBe("CBE Business");
  });

  test("parses detailed founder balances and transactions", () => {
    const balances = parseDetailedFounderBalances({
      currency: "ETB",
      totalFounderPayable: "3000.00",
      totalFounderReceivable: "500.00",
      founders: [
        {
          founderUserId: "f1",
          founderName: "Kenenisa Jaleto",
          capitalContributions: "25000.00",
          founderLoansPayable: "2000.00",
          reimbursementPayable: "1000.00",
          salaryPayable: "0.00",
          totalPayable: "3000.00",
          advancesReceivable: "500.00",
          withdrawals: "0.00",
          profitDistributions: "0.00",
        },
      ],
    });
    expect(balances.founders[0]?.founderLoansPayable).toBe("2000.00");

    const txs = parseFounderTransactionsList({
      transactions: [
        {
          id: "tx-1",
          transactionType: "capital_contribution",
          amount: "25000.50",
          currency: "ETB",
          transactionDate: "2026-12-01",
          description: "Initial capital",
          status: "posted",
        },
        {
          id: "tx-2",
          transactionType: "additional_capital_investment",
          amount: "4999.50",
          currency: "ETB",
          transactionDate: "2026-12-10",
          description: "Additional capital",
          status: "posted",
        },
      ],
    });
    const contributions = txs.filter((t) =>
      CONTRIBUTION_TYPES.has(t.transactionType),
    );
    expect(contributions).toHaveLength(2);
    expect(sumDecimalAmounts(contributions)).toEqual({
      amount: "30000.00",
      currency: "ETB",
    });
    // Never a misleading total: mixed currencies or malformed amounts give null.
    expect(
      sumDecimalAmounts([
        { amount: "1.00", currency: "ETB" },
        { amount: "1.00", currency: "USD" },
      ]),
    ).toBeNull();
    expect(sumDecimalAmounts([{ amount: "abc" }])).toBeNull();

    const txDetail = parseFounderTransactionDetail({
      transaction: {
        id: "tx-1",
        transactionType: "capital_contribution",
        amount: "25000.50",
        status: "posted",
      },
      approvals: [{ id: "a1", founderUserId: "f1", decision: "approved" }],
    });
    expect(txDetail.approvals).toHaveLength(1);
  });
});
