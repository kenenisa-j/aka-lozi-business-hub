import {
  amountStillToPay,
  isValidPaymentAmount,
  parseExpensePayments,
  paymentSourceFor,
  totalPaid,
} from "@/features/expenses/payments";

const payment = (netAmount: string) => ({
  id: "p",
  paidByUserId: "u",
  paymentSource: "personal_funds" as const,
  paymentMethod: "cash" as const,
  amount: netAmount,
  netAmount,
  paymentDate: "2026-12-18",
  externalReference: null,
  reversalStatus: "not_reversed",
});

describe("expense payments", () => {
  it("works out what is still to pay without rounding errors", () => {
    expect(amountStillToPay("3000.00", [])).toBe("3000.00");
    expect(amountStillToPay("3000.00", [payment("1000.10"), payment("0.20")])).toBe("1999.70");
    expect(amountStillToPay("100.00", [payment("100.00")])).toBe("0.00");
    expect(totalPaid([payment("0.10"), payment("0.20")])).toBe("0.30");
  });

  it("accepts only positive amounts that fit what is left", () => {
    expect(isValidPaymentAmount("500", "1000.00")).toBe(true);
    expect(isValidPaymentAmount("1000.00", "1000.00")).toBe(true);
    expect(isValidPaymentAmount("1000.01", "1000.00")).toBe(false);
    expect(isValidPaymentAmount("0", "1000.00")).toBe(false);
    expect(isValidPaymentAmount("12.345", "1000.00")).toBe(false);
    expect(isValidPaymentAmount("abc", "1000.00")).toBe(false);
  });

  it("pays from the business only for business money; every founder treatment is own pocket", () => {
    expect(paymentSourceFor("company_funds")).toBe("company_account");
    expect(paymentSourceFor("personal_funds")).toBe("personal_funds");
    expect(paymentSourceFor("founder_loan")).toBe("personal_funds");
    expect(paymentSourceFor("capital_contribution")).toBe("personal_funds");
  });

  it("parses a payment list and rejects bad payloads", () => {
    const list = parseExpensePayments([
      {
        id: "1",
        paidByUserId: "u",
        paymentSource: "personal_funds",
        paymentMethod: "mobile_money",
        amount: "50.00",
        netAmount: "50.00",
        paymentDate: "2026-12-18",
        externalReference: null,
        reversalStatus: "not_reversed",
      },
    ]);
    expect(list[0]?.paymentMethod).toBe("mobile_money");
    expect(() => parseExpensePayments({})).toThrow();
  });
});
