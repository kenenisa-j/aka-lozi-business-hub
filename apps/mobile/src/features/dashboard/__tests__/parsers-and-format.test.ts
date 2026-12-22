import {
  InvalidPayloadError,
  countExpensesByStatus,
  parseApprovalInbox,
  parseExpenses,
  parseFinancialAccounts,
  parseFounderBalances,
  parseInventoryItems,
} from "@/features/dashboard/parsers";
import {
  formatDate,
  formatDateTime,
  formatDecimalAmount,
  formatMoney,
  humanizeEnum,
} from "@/lib/format";

describe("dashboard parsers", () => {
  it("parses expenses and skips malformed rows", () => {
    const rows = parseExpenses({
      expenses: [
        {
          id: "e1",
          referenceNumber: "EXP-0001",
          description: "Raw peanuts",
          amount: "12500.00",
          currency: "ETB",
          expenseDate: "2026-12-01",
          status: "pending_approval",
          paymentStatus: "unpaid",
        },
        { id: "e2" },
      ],
    });
    expect(rows).toHaveLength(1);
    expect(rows[0]?.amount).toBe("12500.00");
  });

  it("rejects payloads that do not match the endpoint shape", () => {
    expect(() => parseExpenses({ items: [] })).toThrow(InvalidPayloadError);
    expect(() => parseFounderBalances({ founders: [] })).toThrow(InvalidPayloadError);
  });

  it("parses the approval inbox, accounts, inventory and founder balances", () => {
    expect(
      parseApprovalInbox({
        approvals: [
          { approvalId: "a1", expenseId: "e1", amount: "10.00", currency: "ETB", submittedAt: null },
        ],
      }),
    ).toHaveLength(1);
    expect(
      parseFinancialAccounts({
        accounts: [{ id: "f1", name: "Cash", accountType: "cash", currency: "ETB", isActive: true }],
      })[0]?.accountType,
    ).toBe("cash");
    expect(
      parseInventoryItems({ items: [{ id: "i1", name: "Peanuts", isStockTracked: true }] }),
    ).toHaveLength(1);
    const balances = parseFounderBalances({
      currency: "ETB",
      founders: [{ founderUserId: "u1", founderName: "A", totalPayable: "5.00" }],
      totalFounderPayable: "5.00",
      totalFounderReceivable: "0.00",
    });
    expect(balances.founders[0]?.capitalContributions).toBe("0.00");
  });

  it("counts expenses by status in display order", () => {
    const base = {
      referenceNumber: "",
      description: "",
      amount: "1.00",
      currency: "ETB",
      expenseDate: "",
      paymentStatus: null,
    };
    expect(
      countExpensesByStatus([
        { ...base, id: "1", status: "posted" },
        { ...base, id: "2", status: "draft" },
        { ...base, id: "3", status: "draft" },
      ]),
    ).toEqual([
      { status: "draft", count: 2 },
      { status: "posted", count: 1 },
    ]);
  });
});

describe("formatting", () => {
  it("formats decimal strings without floating point", () => {
    expect(formatDecimalAmount("1234567.50")).toBe("1,234,567.50");
    expect(formatDecimalAmount("-3.00")).toBe("-3.00");
    expect(formatDecimalAmount("999")).toBe("999");
    expect(formatDecimalAmount("9007199254740993.01")).toBe("9,007,199,254,740,993.01");
    expect(formatDecimalAmount("abc")).toBe("abc");
    expect(formatMoney("1000.00", "ETB")).toBe("ETB 1,000.00");
  });

  it("formats dates and enum labels", () => {
    expect(formatDate("2026-12-01")).toBe("1 Dec 2026");
    expect(formatDate(null)).toBe("—");
    expect(humanizeEnum("pending_approval")).toBe("Pending approval");
  });
});

describe("formatDateTime", () => {
  it("formats a local timestamp with 12-hour time", () => {
    const local = new Date(2026, 11, 17, 15, 5).toISOString();
    expect(formatDateTime(local)).toBe("17 Dec 2026 · 3:05 PM");
    const midnight = new Date(2026, 0, 2, 0, 9).toISOString();
    expect(formatDateTime(midnight)).toBe("2 Jan 2026 · 12:09 AM");
  });

  it("falls back for date-only, empty and invalid input", () => {
    expect(formatDateTime("2026-12-01")).toBe("1 Dec 2026");
    expect(formatDateTime(null)).toBe("—");
    expect(formatDateTime("not-a-date")).toBe("not-a-date");
  });
});
