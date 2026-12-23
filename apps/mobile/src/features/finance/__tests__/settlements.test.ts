import { buildSettlements, buildStatements } from "@/features/finance/settlements";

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
    expect(lines).toEqual([{ key: "loan-a", kind: "loan", toName: "Kenenisa", fromName: null, toId: "a", fromId: null, cents: 500000 }]);
  });
  it("is empty when nothing is owed", () => {
    expect(buildSettlements([f("a", "A", "0.00"), f("b", "B", "0.00")])).toEqual([]);
  });
});

describe("buildStatements", () => {
  // Kenenisa paid a 200.00 taxi for the three founders.
  const founders = [f("k", "Kenenisa", "133.33"), f("s", "Abdisa", "0.00"), f("r", "Abdurahman", "0.00")];
  const statements = buildStatements(founders, buildSettlements(founders));
  const of = (id: string) => statements.find((s) => s.founderUserId === id)!;

  it("shows the payer who owes them, person by person", () => {
    expect(of("k").owedToThem.map((l) => [l.otherName, l.cents])).toEqual([["Abdisa", 6667], ["Abdurahman", 6666]]);
    expect(of("k").owedToThemCents).toBe(13333);
    expect(of("k").theyOweCents).toBe(0);
  });
  it("shows each of the others what they owe the payer", () => {
    expect(of("s").theyOwe.map((l) => [l.otherName, l.cents])).toEqual([["Kenenisa", 6667]]);
    expect(of("r").theyOwe.map((l) => [l.otherName, l.cents])).toEqual([["Kenenisa", 6666]]);
    expect(of("s").owedToThemCents).toBe(0);
  });
  it("lists nothing for a founder with nothing outstanding", () => {
    const quiet = buildStatements([f("a", "A", "0.00"), f("b", "B", "0.00")], []);
    expect(quiet.every((s) => s.owedToThem.length === 0 && s.theyOwe.length === 0)).toBe(true);
  });
  it("shows a loan as owed to the founder by the business", () => {
    const withLoan = [f("a", "Kenenisa", "0.00", "500.00"), f("b", "B", "0.00")];
    const s = buildStatements(withLoan, buildSettlements(withLoan));
    expect(s[0]!.owedToThem).toEqual([{ key: "loan-a", otherName: "the business", cents: 50000, kind: "loan" }]);
  });
});
