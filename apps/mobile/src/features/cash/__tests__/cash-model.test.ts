import {
  buildClosingBody,
  buildClosingCall,
  buildHandoverBody,
  buildHandoverCall,
  closingProblems,
  emptyClosingDraft,
  emptyHandoverDraft,
  handoverProblems,
  parseBalances,
  parseCashSummary,
  parseClosingDetail,
  parseDayPreview,
  queuedClosings,
  queuedHandovers,
  reconcile,
  unsentSaleCount,
  fmtCents,
  signedCents,
} from "@/features/cash/model";

describe("cash difference", () => {
  it("expects the cash sales and names the difference", () => {
    expect(reconcile("2000.00", "1850.00")).toEqual({ difference: "-150.00", outcome: "shortage" });
    expect(reconcile("2000.00", "2010.50")).toEqual({ difference: "10.50", outcome: "overage" });
    expect(reconcile("2000.00", "2000")).toEqual({ difference: "0.00", outcome: "balanced" });
    expect(reconcile("2000.00", "abc")).toBeNull();
  });
  it("money text round-trips exactly", () => {
    expect(fmtCents(signedCents("-1234.5"))).toBe("-1234.50");
    expect(signedCents("0.07")).toBe(BigInt(7));
  });
});

describe("a closing before it is sent", () => {
  const draft = (over = {}) => ({ ...emptyClosingDraft("11111111-1111-4111-8111-111111111111", "2026-12-19"), countedCash: "1850", ...over });
  it("needs the counted cash, and an explanation for any difference", () => {
    expect(closingProblems(draft({ countedCash: "" }), "2000.00")).toHaveLength(1);
    expect(closingProblems(draft(), "2000.00")[0]).toMatch(/short by 150\.00/);
    expect(closingProblems(draft({ explanation: "gave change" }), "2000.00")).toEqual([]);
    expect(closingProblems(draft({ countedCash: "2000" }), "2000.00")).toEqual([]);
  });
  it("is sent under its own stable id", () => {
    const body = buildClosingBody(draft({ explanation: " gave change " }), true);
    expect(body).toMatchObject({ clientClosingId: "11111111-1111-4111-8111-111111111111", countedCash: "1850.00", explanation: "gave change", submit: true });
    const { call } = buildClosingCall("biz-1", body);
    expect(call.idempotencyKey).toBe(body.clientClosingId);
    expect(call.path).toBe("/api/v1/businesses/biz-1/closings");
  });
});

describe("a handover before it is sent", () => {
  const draft = (over = {}) => ({ ...emptyHandoverDraft("22222222-2222-4222-8222-222222222222", "2026-12-19T10:00:00Z"), receivingFounderId: "f1", receivingFounderName: "Founder", amount: "500", ...over });
  it("needs a positive amount, a founder, and not more than can be handed over", () => {
    expect(handoverProblems(draft(), "800.00")).toEqual([]);
    expect(handoverProblems(draft({ amount: "0" }), null)).toHaveLength(1);
    expect(handoverProblems(draft({ amount: "-3" }), null)).toHaveLength(1);
    expect(handoverProblems(draft({ amount: "900" }), "800.00")[0]).toMatch(/at most 800\.00/);
    expect(handoverProblems(draft({ receivingFounderId: "" }), "800.00")[0]).toMatch(/founder/);
  });
  it("is sent under its own stable id", () => {
    const { call } = buildHandoverCall("biz-1", buildHandoverBody(draft(), true));
    expect(call.idempotencyKey).toBe("22222222-2222-4222-8222-222222222222");
    expect(call.path).toBe("/api/v1/businesses/biz-1/cash-handovers");
  });
});

describe("what is waiting on the phone", () => {
  const entry = (tag: string, body: Record<string, unknown>) => ({ id: `e-${tag}`, status: "pending", message: null, operation: { kind: "api.call", tag, body } }) as never;
  it("finds queued closings, handovers and unsent sales", () => {
    const entries = [
      entry("closing.submit", { clientClosingId: "c1" }),
      entry("handover.submit", { clientHandoverId: "h1", amount: "5.00" }),
      entry("sale.record", { clientSaleId: "s1" }),
      entry("sale.record", { clientSaleId: "s2" }),
    ];
    expect(queuedClosings(entries).map((q) => q.id)).toEqual(["c1"]);
    expect(queuedHandovers(entries).map((q) => q.id)).toEqual(["h1"]);
    expect(unsentSaleCount(entries)).toBe(2);
  });
});

describe("reading what AKA LOZI sends", () => {
  it("refuses broken answers and reads good ones", () => {
    expect(() => parseDayPreview({})).toThrow();
    expect(() => parseClosingDetail({})).toThrow();
    expect(() => parseBalances({})).toThrow();
    const day = parseDayPreview({ date: "2026-12-19", figures: { salesCount: 3, totalSales: "3500.00", expectedCash: "2000.00" }, sales: [], closing: null });
    expect(day.figures.totalSales).toBe("3500.00");
    const sum = parseCashSummary({ scope: "mine", outstanding: "800.00", balances: [], recent: [] });
    expect(sum.outstanding).toBe("800.00");
  });
});
