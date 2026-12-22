import {
  buildBatchBody,
  buildBatchCall,
  buildHistory,
  confirmationNumbers,
  draftFromDetail,
  draftProblems,
  emptyDraft,
  matchesFilters,
  parseBatchList,
  parseMaterials,
  stockChanges,
  toMilli,
  type BatchDraft,
  type BatchListItem,
  type MaterialItem,
  type ProductRef,
} from "@/features/production/model";

const mat = (id: string, name: string, category: string, unit: string, stock: string, unitCost: string | null): MaterialItem => ({
  id,
  itemCode: id,
  name,
  category,
  unit,
  stock,
  isFinishedProduct: false,
  unitCost,
});
const materials: MaterialItem[] = [
  mat("peanuts", "Raw peanuts", "peanuts", "kg", "100", "50.00"),
  mat("jars", "Jars", "jars_and_lids", "pcs", "200", "5.00"),
  mat("salt", "Salt", "other_raw_materials", "kg", "2", null),
  { ...mat("pb250", "Peanut butter 250g", "finished_products", "jar", "0", null), isFinishedProduct: true },
];
const products: ProductRef[] = [{ id: "p1", name: "Peanut butter", sizeLabel: "250g", inventoryItemId: "pb250" }];

function draft(over: Partial<BatchDraft> = {}): BatchDraft {
  return {
    ...emptyDraft("11111111-1111-4111-8111-111111111111", "2026-12-19", "Abebe"),
    materials: { peanuts: "10", jars: "40" },
    outputs: { p1: { containers: "40", weightKg: "10" } },
    ...over,
  };
}

describe("numbers", () => {
  it("reads quantities exactly and refuses bad text", () => {
    expect(toMilli("10")).toBe(BigInt(10000));
    expect(toMilli("0.5")).toBe(BigInt(500));
    expect(toMilli("1.2345")).toBeNull();
    expect(toMilli("abc")).toBeNull();
    expect(toMilli("-1")).toBeNull();
  });
});

describe("draftProblems", () => {
  it("accepts a complete, in-stock batch", () => {
    expect(draftProblems(draft(), materials, products, true)).toEqual([]);
  });

  it("needs materials and output", () => {
    const problems = draftProblems(draft({ materials: {}, outputs: {} }), materials, products, true);
    expect(problems.map((p) => p.step)).toEqual(expect.arrayContaining(["materials", "output"]));
  });

  it("refuses a fractional number of containers", () => {
    const problems = draftProblems(draft({ outputs: { p1: { containers: "2.5", weightKg: "1" } } }), materials, products, true);
    expect(problems.some((p) => p.step === "output")).toBe(true);
  });

  it("refuses using more than the stock, online only", () => {
    const big = draft({ materials: { peanuts: "500", jars: "40" } });
    const online = draftProblems(big, materials, products, true);
    expect(online.some((p) => /Not enough Raw peanuts/.test(p.message))).toBe(true);
    // offline the phone cannot know the real stock, so it does not guess
    expect(draftProblems(big, materials, products, false)).toEqual([]);
  });

  it("counts losses against stock too", () => {
    const withLoss = draft({
      materials: { peanuts: "95", jars: "40" },
      losses: [{ key: "l", lossType: "spillage", inventoryItemId: "peanuts", label: "", unit: "kg", quantity: "10", reason: "Spilled", notes: "" }],
    });
    expect(draftProblems(withLoss, materials, products, true).some((p) => /Not enough Raw peanuts/.test(p.message))).toBe(true);
  });

  it("every loss needs a reason", () => {
    const d = draft({ losses: [{ key: "l", lossType: "spillage", inventoryItemId: "peanuts", label: "", unit: "kg", quantity: "1", reason: "", notes: "" }] });
    expect(draftProblems(d, materials, products, true).some((p) => p.step === "losses")).toBe(true);
  });
});

describe("what completing would change", () => {
  it("shows before, change and after for each item", () => {
    const changes = stockChanges(draft(), materials, products);
    const peanuts = changes.find((c) => c.itemId === "peanuts");
    expect(peanuts).toMatchObject({ before: "100", change: "-10", after: "90" });
    expect(changes.find((c) => c.itemId === "pb250")).toMatchObject({ before: "0", change: "+40", after: "40" });
  });

  it("gives an estimated cost only when every material has a recorded cost", () => {
    expect(confirmationNumbers(draft(), materials).estimatedCost).toBe("700.00");
    const withSalt = draft({ materials: { peanuts: "10", salt: "1" } });
    expect(confirmationNumbers(withSalt, materials).estimatedCost).toBeNull();
  });
});

describe("the request", () => {
  it("keeps the stable batch id and the exact quantities", () => {
    const body = buildBatchBody(draft(), true);
    expect(body.clientBatchId).toBe("11111111-1111-4111-8111-111111111111");
    expect(body.complete).toBe(true);
    expect(body.materials).toEqual([
      { inventoryItemId: "peanuts", quantity: "10" },
      { inventoryItemId: "jars", quantity: "40" },
    ]);
    expect(body.outputs).toEqual([{ productId: "p1", containers: "40", totalWeightKg: "10" }]);
  });

  it("uses the batch id as the idempotency key", () => {
    const { call } = buildBatchCall("biz-1", buildBatchBody(draft(), true));
    expect(call.idempotencyKey).toBe("11111111-1111-4111-8111-111111111111");
    expect(call.path).toBe("/api/v1/businesses/biz-1/production");
  });

  it("a draft saved on AKA LOZI comes back with the same id", () => {
    const body = buildBatchBody(draft(), false);
    const restored = draftFromDetail({
      id: "b1",
      batchNumber: "PB-1",
      clientBatchId: body.clientBatchId,
      productName: body.productName,
      productionDate: body.productionDate,
      notes: null,
      responsibleName: body.responsibleName,
      status: "draft",
      createdAt: "",
      completedAt: null,
      reversedAt: null,
      reversalReason: null,
      createdByUserId: "u",
      completedByUserId: null,
      totalContainers: "0",
      totalOutputKg: "0",
      yield: { inputKg: "0", lossKg: "0", expectedKg: "0", actualKg: "0", differenceKg: "0" },
      cost: { status: null, materialCost: null },
      materials: [{ id: "m", inventoryItemId: "peanuts", itemName: "Raw peanuts", quantity: "10", unit: "kg", totalCost: null }],
      outputs: [{ id: "o", productId: "p1", productName: "Peanut butter", sizeLabel: "250g", containers: "40", totalWeightKg: "10", totalCost: null }],
      losses: [],
      movements: [],
      audit: [],
    });
    expect(restored.clientBatchId).toBe(body.clientBatchId);
    expect(restored.materials).toEqual({ peanuts: "10" });
    expect(restored.outputs).toEqual({ p1: { containers: "40", weightKg: "10" } });
  });
});

describe("parsers", () => {
  it("reads materials and refuses a broken response", () => {
    expect(parseMaterials({ items: [{ id: "a", name: "A", stock: "3" }] })[0]).toMatchObject({ id: "a", stock: "3", unitCost: null });
    expect(() => parseMaterials({})).toThrow();
    expect(() => parseBatchList({})).toThrow();
  });
});

describe("history", () => {
  const server = (over: Partial<BatchListItem>): BatchListItem => ({
    id: "s1",
    batchNumber: "PB-0001",
    clientBatchId: "c1",
    productName: "Peanut butter",
    productionDate: "2026-12-10",
    responsibleName: "Abebe",
    status: "completed",
    totalContainers: "40",
    totalOutputKg: "10",
    products: ["Peanut butter 250g"],
    costStatus: "complete",
    ...over,
  });
  const queuedEntry = (clientBatchId: string, complete: boolean, status = "pending") =>
    ({
      id: `e-${clientBatchId}`,
      status,
      message: null,
      operation: { kind: "api.call", tag: "production.batch", body: buildBatchBody(draft({ clientBatchId }), complete) },
    }) as never;

  it("shows a batch that is still on the phone as waiting, newest first", () => {
    const items = buildHistory([server({})], [queuedEntry("c2", true)]);
    expect(items.map((i) => i.kind)).toEqual(["queued", "server"]);
    expect(items[0]?.key).toBe("local-c2");
  });

  it("does not show a batch twice once the server has it", () => {
    expect(buildHistory([server({})], [queuedEntry("c1", true)])).toHaveLength(1);
  });

  it("filters by status, date and text", () => {
    const [item] = buildHistory([server({})], []);
    const base = { q: "", status: "all" as const, from: "", to: "" };
    expect(matchesFilters(item!, base)).toBe(true);
    expect(matchesFilters(item!, { ...base, status: "draft" })).toBe(false);
    expect(matchesFilters(item!, { ...base, from: "2026-12-11" })).toBe(false);
    expect(matchesFilters(item!, { ...base, to: "2026-12-10" })).toBe(true);
    expect(matchesFilters(item!, { ...base, q: "pb-0001" })).toBe(true);
    expect(matchesFilters(item!, { ...base, q: "zzz" })).toBe(false);
  });
});
