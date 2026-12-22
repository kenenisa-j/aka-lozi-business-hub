import {
  countExpensesByStatus,
  parseApprovalInbox,
  parseExpenses,
  parseFinancialAccounts,
  parseFounderBalances,
  parseInventoryItems,
  sumActiveExpenseAmounts,
} from "../parsers";

describe("dashboard parsers", () => {
  test("sumActiveExpenseAmounts sums decimal ETB strings without floating-point drift and excludes rejected/voided", () => {
    const expenses = parseExpenses({
      expenses: [
        {
          id: "1",
          referenceNumber: "EXP-001",
          description: "Raw peanuts",
          amount: "10000.55",
          currency: "ETB",
          expenseDate: "2026-12-10",
          status: "posted",
        },
        {
          id: "2",
          referenceNumber: "EXP-002",
          description: "Jars",
          amount: "2449.45",
          currency: "ETB",
          expenseDate: "2026-12-11",
          status: "pending_approval",
        },
        {
          id: "3",
          referenceNumber: "EXP-003",
          description: "Rejected item",
          amount: "500.00",
          currency: "ETB",
          expenseDate: "2026-12-12",
          status: "rejected",
        },
      ],
    });

    expect(sumActiveExpenseAmounts(expenses)).toEqual({
      amount: "12450.00",
      currency: "ETB",
      activeCount: 2,
    });
    expect(countExpensesByStatus(expenses)).toEqual([
      { status: "pending_approval", count: 1 },
      { status: "posted", count: 1 },
      { status: "rejected", count: 1 },
    ]);
  });

  test("parseApprovalInbox, parseFounderBalances, parseFinancialAccounts, and parseInventoryItems parse valid payloads", () => {
    expect(
      parseApprovalInbox({
        approvals: [
          {
            approvalId: "a1",
            expenseId: "e1",
            referenceNumber: "EXP-010",
            description: "Office supplies",
            amount: "2500.00",
            currency: "ETB",
            submittedAt: "2026-12-15",
          },
        ],
      }),
    ).toHaveLength(1);

    expect(
      parseFounderBalances({
        currency: "ETB",
        totalFounderPayable: "1500.00",
        totalFounderReceivable: "0.00",
        founders: [],
      }).totalFounderPayable,
    ).toBe("1500.00");

    expect(
      parseFinancialAccounts({
        accounts: [{ id: "acc-1", name: "Main Cash", accountType: "cash" }],
      }),
    ).toHaveLength(1);

    expect(
      parseInventoryItems({
        items: [{ id: "inv-1", itemCode: "PNT-1", name: "Raw Peanuts" }],
      }),
    ).toHaveLength(1);
  });
});
