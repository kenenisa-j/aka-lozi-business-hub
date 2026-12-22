import { buildSettlements } from "@/features/finance/settlements";

const f = (id: string, name: string, reimb: string, loan = "0.00") => ({
  founderUserId: id,
  founderName: name,
  reimbursementPayable: reimb,
  founderLoansPayable: loan,
});

describe("buildSettlements", () => {
  it("splits what is owed to the payer between the other founders", () => {
    const lines = buildSettlements([f("a", "Kenenisa", "3333.33"), f("b", "Abdurahman", "0.00"), f("c", "Abdisa", "0.00")]);
    expect(lines.map((l) => [l.fromName, l.toName, l.cents])).toEqual([
      ["Abdurahman", "Kenenisa", 166667],
      ["Abdisa", "Kenenisa", 166666],
    ]);
  });
  it("lists loans owed to a founder", () => {
    const lines = buildSettlements([f("a", "Kenenisa", "0.00", "5000.00"), f("b", "B", "0.00")]);
    expect(lines).toEqual([{ key: "loan-a", kind: "loan", toName: "Kenenisa", fromName: null, cents: 500000 }]);
  });
  it("is empty when nothing is owed", () => {
    expect(buildSettlements([f("a", "A", "0.00"), f("b", "B", "0.00")])).toEqual([]);
  });
});
