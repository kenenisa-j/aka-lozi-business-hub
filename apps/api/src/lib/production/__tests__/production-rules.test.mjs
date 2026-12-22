import assert from "node:assert/strict";
import fs from "node:fs";
import test from "node:test";
import { allocateCost, assertCanComplete, batchHash, normalizeBatch, yieldSummary } from "../production-rules.ts";

const A = "11111111-1111-4111-8111-111111111111";
const B = "22222222-2222-4222-8222-222222222222";
const ID = "33333333-3333-4333-8333-333333333333";
const input = (over = {}) => ({
  clientBatchId: ID, productName: "Peanut butter", productionDate: "2026-12-19", responsibleName: "Abdisa",
  materials: [{ inventoryItemId: A, quantity: "5" }], outputs: [{ productId: B, containers: "10", totalWeightKg: "2.5" }],
  losses: [], complete: true, ...over,
});

test("a valid batch is normalised, a draft may be empty, completion needs lines", () => {
  const n = normalizeBatch(input());
  assert.equal(n.materials[0].quantityMilli, 5000n);
  assert.equal(n.outputs[0].containersMilli, 10000n);
  assert.doesNotThrow(() => assertCanComplete(n));
  const empty = normalizeBatch(input({ materials: [], outputs: [] }));
  assert.throws(() => assertCanComplete(empty), /material/);
});

test("bad quantities, dates, containers and losses are refused", () => {
  for (const bad of [
    { materials: [{ inventoryItemId: A, quantity: "0" }] },
    { materials: [{ inventoryItemId: A, quantity: "-2" }] },
    { materials: [{ inventoryItemId: A, quantity: "1.2345" }] },
    { outputs: [{ productId: B, containers: "1.5", totalWeightKg: "1" }] },
    { productionDate: "2026-13-01" },
    { losses: [{ lossType: "spillage", quantity: "1", reason: "" }] },
    { losses: [{ lossType: "raw_material", quantity: "1", reason: "burnt" }] },
    { losses: [{ lossType: "nope", quantity: "1", reason: "burnt" }] },
  ]) assert.throws(() => normalizeBatch(input(bad)), /Conflict/);
});

test("the same content hashes the same, changed content does not", () => {
  const n = normalizeBatch(input());
  const h = batchHash(ID, n, "2026-12-19");
  assert.equal(h, batchHash(ID, normalizeBatch(input()), "2026-12-19"));
  assert.notEqual(h, batchHash(ID, normalizeBatch(input({ materials: [{ inventoryItemId: A, quantity: "6" }] })), "2026-12-19"));
});

test("yield difference is shown, never invented as a loss", () => {
  const y = yieldSummary([{ quantityMilli: 5000n, unit: "kg" }, { quantityMilli: 10000n, unit: "pcs" }], [{ quantityMilli: 500n, unit: "kg" }], 3000n);
  assert.deepEqual(y, { inputKg: "5.000", lossKg: "0.500", expectedKg: "4.500", actualKg: "3.000", differenceKg: "-1.500" });
});

test("cost is shared exactly, remainder to the last line", () => {
  const parts = allocateCost(10000n, [{ weightMilli: 1000n, containersMilli: 4000n }, { weightMilli: 2000n, containersMilli: 3000n }, { weightMilli: 0n, containersMilli: 0n }]);
  assert.equal(parts.reduce((s, p) => s + p, 0n), 10000n);
  assert.deepEqual(allocateCost(900n, [{ weightMilli: 0n, containersMilli: 1000n }, { weightMilli: 0n, containersMilli: 2000n }]), [300n, 600n]);
});

test("production access rules are in the code", () => {
  const src = fs.readFileSync("src/lib/production/production.ts", "utf8");
  const part = (fn) => src.slice(src.indexOf(`export async function ${fn}`));
  assert.match(part("saveBatch").slice(0, 3000), /"production\.manage"/);
  assert.match(part("reverseBatch").slice(0, 1200), /\["partner"\]/);
  for (const fn of ["listBatches", "getBatch", "productionSummary", "listProductionMaterials"]) {
    assert.match(part(fn).slice(0, 700), /"production\.view"/, fn);
  }
  assert.equal(/allowSalesOperator/.test(src), false, "operators are never opted in");
});
