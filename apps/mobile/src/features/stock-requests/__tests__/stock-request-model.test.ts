import {
  buildMine,
  buildRequestBody,
  buildRequestCall,
  draftProblems,
  emptyDraft,
  fulfillCheck,
  matchesMine,
  parseRequestDetail,
  parseRequestList,
  parseSummary,
  reviewOutcome,
  summarizeItems,
  waitingLabel,
  type DetailItem,
  type RequestDraft,
  type RequestListItem,
} from "@/features/stock-requests/model";

const ID = "11111111-1111-4111-8111-111111111111";

function draft(over: Partial<RequestDraft> = {}): RequestDraft {
  return {
    ...emptyDraft(ID, "2026-12-19"),
    reason: "Need more peanuts",
    items: [{ inventoryItemId: "peanuts", name: "Raw peanuts", category: "peanuts", unit: "kg", quantity: "20" }],
    ...over,
  };
}

const item = (over: Partial<DetailItem> = {}): DetailItem => ({
  id: "i1",
  inventoryItemId: "peanuts",
  name: "Raw peanuts",
  category: "peanuts",
  unit: "kg",
  requested: "20.000",
  approved: null,
  issued: "0.000",
  outstanding: null,
  notApproved: null,
  ...over,
});

describe("checking a draft before it is sent", () => {
  it("accepts a complete request", () => {
    expect(draftProblems(draft())).toEqual([]);
  });
  it("needs items, a reason and positive quantities", () => {
    expect(draftProblems(draft({ items: [] })).map((p) => p.message)).toContain("Add at least one item.");
    expect(draftProblems(draft({ reason: " " })).map((p) => p.message)).toContain("Say why the supplies are needed.");
    for (const quantity of ["", "0", "-2", "abc", "1.2345"]) {
      const problems = draftProblems(draft({ items: [{ inventoryItemId: "p", name: "Raw peanuts", category: "peanuts", unit: "kg", quantity }] }));
      expect(problems.some((p) => p.message.startsWith("Raw peanuts"))).toBe(true);
    }
  });
});

describe("the request that is sent", () => {
  it("keeps the stable id, the item's own unit and exact quantities", () => {
    const body = buildRequestBody(draft({ notes: "  soon " }), true);
    expect(body).toMatchObject({ clientRequestId: ID, submit: true, notes: "soon", reason: "Need more peanuts" });
    expect(body.items).toEqual([{ inventoryItemId: "peanuts", quantity: "20", unit: "kg" }]);
    expect(buildRequestBody(draft(), false).submit).toBe(false);
  });
  it("uses the request id as the idempotency key", () => {
    const { call } = buildRequestCall("biz-1", buildRequestBody(draft(), true));
    expect(call.idempotencyKey).toBe(ID);
    expect(call.path).toBe("/api/v1/businesses/biz-1/stock-requests");
    expect(call.tag).toBe("stock.request");
  });
});

describe("the founder's review", () => {
  const items = [item({ id: "i1" }), item({ id: "i2", name: "Jars", unit: "pcs", requested: "50.000" })];
  it("approving everything is a plain approval", () => {
    const o = reviewOutcome(items, {}, "");
    expect(o.kind).toBe("approved");
    expect(o.lines).toEqual([{ requestItemId: "i1", approvedQuantity: "20" }, { requestItemId: "i2", approvedQuantity: "50" }]);
  });
  it("approving less shows what stays unapproved and needs a reason", () => {
    expect(reviewOutcome(items, { i1: "15" }, "").problems.join(" ")).toMatch(/why part/);
    const o = reviewOutcome(items, { i1: "15" }, "Keeping some");
    expect(o.kind).toBe("partially_approved");
    expect(o.notApproved).toEqual({ i1: "5", i2: "0" });
  });
  it("refuses more than requested, bad numbers, and approving nothing", () => {
    expect(reviewOutcome(items, { i1: "21" }, "x").kind).toBe("invalid");
    expect(reviewOutcome(items, { i1: "abc" }, "x").kind).toBe("invalid");
    expect(reviewOutcome(items, { i1: "0", i2: "0" }, "x").problems.join(" ")).toMatch(/Reject/);
  });
});

describe("issuing supplies", () => {
  const items = [item({ approved: "15.000", issued: "10.000", outstanding: "5.000", notApproved: "5.000" })];
  it("accepts up to what is still approved", () => {
    expect(fulfillCheck(items, { i1: "5" })).toEqual({ problems: [], lines: [{ requestItemId: "i1", quantity: "5" }] });
  });
  it("refuses more than the approved outstanding quantity", () => {
    expect(fulfillCheck(items, { i1: "6" }).problems.join(" ")).toMatch(/only 5\.000 kg is still approved/);
  });
  it("needs at least one quantity, above zero", () => {
    expect(fulfillCheck(items, {}).problems).toHaveLength(1);
    expect(fulfillCheck(items, { i1: "0" }).problems.join(" ")).toMatch(/above zero/);
  });
});

describe("reading what AKA LOZI sends", () => {
  it("parses lists, summaries and details, and refuses a broken answer", () => {
    expect(() => parseRequestList({})).toThrow();
    expect(() => parseSummary({})).toThrow();
    expect(() => parseRequestDetail({})).toThrow();
    const list = parseRequestList({ requests: [{ id: "r1", requestRef: "SR-00001", status: "pending", stage: "pending", items: [{ name: "Peanuts", unit: "kg", requested: "20.000", issued: "0.000" }], itemCount: 1 }] });
    expect(list[0]).toMatchObject({ id: "r1", requestRef: "SR-00001", itemCount: 1 });
    const summary = parseSummary({ scope: "mine", counts: { pending: 2, partiallyApproved: 1 }, recent: [] });
    expect(summary.counts.pending).toBe(2);
    expect(summary.scope).toBe("mine");
  });
});

describe("the operator's own list", () => {
  const server = (over: Partial<RequestListItem>): RequestListItem => ({
    id: "s1",
    requestRef: "SR-00001",
    clientRequestId: "c1",
    requesterName: "Me",
    requestDate: "2026-12-10",
    priority: "normal",
    status: "pending",
    stage: "pending",
    submittedAt: null,
    updatedAt: "",
    itemCount: 1,
    items: [],
    awaitingConfirmation: 0,
    ...over,
  });
  const queued = (clientRequestId: string) =>
    ({ id: `e-${clientRequestId}`, status: "pending", message: null, operation: { kind: "api.call", tag: "stock.request", body: buildRequestBody(draft({ clientRequestId }), true) } }) as never;

  it("shows what is waiting on the phone and the draft, newest first, and never twice", () => {
    const items = buildMine([server({})], [queued("c2"), queued("c1")], draft({ clientRequestId: "c3", requestDate: "2026-12-18" }));
    expect(items.map((i) => i.kind)).toEqual(["queued", "draft", "server"]);
    expect(items.filter((i) => i.kind === "queued")).toHaveLength(1);
  });
  it("an empty draft is not listed", () => {
    expect(buildMine([], [], draft({ items: [] }))).toHaveLength(0);
  });
  it("filters by status; things not yet sent count as pending", () => {
    const mine = buildMine([server({ id: "a", status: "approved", stage: "awaiting_fulfillment", clientRequestId: "ca" }), server({ id: "b", status: "rejected", stage: "rejected", clientRequestId: "cb" })], [queued("c9")], null);
    const ids = (f: Parameters<typeof matchesMine>[1]) => mine.filter((m) => matchesMine(m, f)).map((m) => m.key);
    expect(ids("approved")).toEqual(["a"]);
    expect(ids("rejected")).toEqual(["b"]);
    expect(ids("awaiting_fulfillment")).toEqual(["a"]);
    expect(ids("pending")).toEqual(["local-c9"]);
    expect(ids("all")).toHaveLength(3);
  });
});

describe("small helpers", () => {
  it("describes how long a request has waited", () => {
    const now = new Date("2026-12-19T12:00:00Z").getTime();
    expect(waitingLabel("2026-12-19T11:30:00Z", now)).toBe("30 min");
    expect(waitingLabel("2026-12-19T06:00:00Z", now)).toBe("6 h");
    expect(waitingLabel("2026-12-15T12:00:00Z", now)).toBe("4 days");
    expect(waitingLabel(null, now)).toBe("");
  });
  it("summarises items briefly", () => {
    const lines = [1, 2, 3].map((n) => ({ name: `Item ${n}`, unit: "kg", requested: String(n), approved: null, issued: "0" }));
    expect(summarizeItems(lines)).toBe("Item 1 1 kg, Item 2 2 kg +1 more");
  });
});
