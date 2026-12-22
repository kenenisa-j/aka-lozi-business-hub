import assert from "node:assert/strict";
import fs from "node:fs";
import test from "node:test";
import {
  fulfillmentHash,
  normalizeRequest,
  parseFulfillLines,
  planFulfillment,
  requestHash,
  requestRef,
  resolveDecision,
  stageOf,
} from "../request-rules.ts";

const A = "11111111-1111-4111-8111-111111111111";
const B = "22222222-2222-4222-8222-222222222222";
const base = (over = {}) => ({
  clientRequestId: "33333333-3333-4333-8333-333333333333",
  requestDate: "2026-12-19",
  reason: "Need more peanuts",
  items: [{ inventoryItemId: A, quantity: "20", unit: "kg" }],
  ...over,
});

test("a request needs a real date, a reason, items and positive quantities", () => {
  assert.equal(normalizeRequest(base()).items[0].quantityMilli, 20000n);
  assert.throws(() => normalizeRequest(base({ requestDate: "2026-02-30" })), /real date/);
  assert.throws(() => normalizeRequest(base({ reason: "no" })), /why/);
  assert.throws(() => normalizeRequest(base({ items: [] })), /at least one/);
  assert.throws(() => normalizeRequest(base({ items: [{ inventoryItemId: A, quantity: "0", unit: "kg" }] })), /above zero/);
  assert.throws(() => normalizeRequest(base({ items: [{ inventoryItemId: A, quantity: "-1", unit: "kg" }] })), /number/);
  assert.throws(() => normalizeRequest(base({ items: [{ inventoryItemId: A, quantity: "1", unit: "" }] })), /unit/);
  assert.throws(
    () => normalizeRequest(base({ items: [{ inventoryItemId: A, quantity: "1", unit: "kg" }, { inventoryItemId: A, quantity: "2", unit: "kg" }] })),
    /twice/,
  );
  assert.throws(() => normalizeRequest(base({ priority: "whenever" })), /priority/);
});

test("the request hash ignores item order but notices any change", () => {
  const two = [{ inventoryItemId: A, quantity: "1", unit: "kg" }, { inventoryItemId: B, quantity: "2", unit: "pcs" }];
  const h1 = requestHash(base().clientRequestId, normalizeRequest(base({ items: two })));
  const h2 = requestHash(base().clientRequestId, normalizeRequest(base({ items: [...two].reverse() })));
  const h3 = requestHash(base().clientRequestId, normalizeRequest(base({ items: two, reason: "Different reason" })));
  assert.equal(h1, h2);
  assert.notEqual(h1, h3);
});

test("request numbers are padded", () => {
  assert.equal(requestRef(7), "SR-00007");
});

const items = [
  { id: "i1", requestedMilli: 20000n },
  { id: "i2", requestedMilli: 50000n },
];

test("approving with no quantities approves everything", () => {
  const r = resolveDecision(items, "approve", null, undefined);
  assert.equal(r.status, "approved");
  assert.deepEqual(r.lines.map((l) => l.notApprovedMilli), [0n, 0n]);
});

test("approving less than requested is a partial approval and needs a comment", () => {
  const lines = [{ requestItemId: "i1", approvedQuantity: "15" }, { requestItemId: "i2", approvedQuantity: "50" }];
  assert.throws(() => resolveDecision(items, "approve", "", lines), /why part/);
  const r = resolveDecision(items, "approve", "Keeping some", lines);
  assert.equal(r.status, "partially_approved");
  assert.equal(r.lines[0].approvedMilli, 15000n);
  assert.equal(r.lines[0].notApprovedMilli, 5000n);
});

test("a decision can never approve more than requested, or nothing at all", () => {
  assert.throws(() => resolveDecision(items, "approve", "x", [{ requestItemId: "i1", approvedQuantity: "21" }]), /more than/);
  assert.throws(() => resolveDecision(items, "approve", "ok then", [{ requestItemId: "i1", approvedQuantity: "0" }]), /Reject/);
  assert.throws(() => resolveDecision(items, "approve", "x", [{ requestItemId: "nope", approvedQuantity: "1" }]), /does not belong/);
  assert.throws(() => resolveDecision(items, "approve", "x", [{ requestItemId: "i1", approvedQuantity: "1" }, { requestItemId: "i1", approvedQuantity: "2" }]), /twice/);
});

test("a rejection needs a reason and approves nothing", () => {
  assert.throws(() => resolveDecision(items, "reject", "", undefined), /reason/);
  const r = resolveDecision(items, "reject", "No stock", undefined);
  assert.equal(r.status, "rejected");
  assert.ok(r.lines.every((l) => l.approvedMilli === 0n));
});

const fulfil = [
  { id: "i1", name: "Peanuts", approvedMilli: 15000n, issuedMilli: 0n },
  { id: "i2", name: "Jars", approvedMilli: 50000n, issuedMilli: 0n },
];

test("issuing part of the approved quantity keeps the request open", () => {
  const plan = planFulfillment(fulfil, [{ requestItemId: "i1", quantity: "10" }]);
  assert.equal(plan.statusAfter, "partially_fulfilled");
  assert.equal(plan.lines[0].quantityMilli, 10000n);
});

test("issuing everything approved fulfils the request", () => {
  const plan = planFulfillment(fulfil, [{ requestItemId: "i1", quantity: "15" }, { requestItemId: "i2", quantity: "50" }]);
  assert.equal(plan.statusAfter, "fulfilled");
  const rest = planFulfillment([{ ...fulfil[0], issuedMilli: 10000n }, { ...fulfil[1], issuedMilli: 50000n }], [{ requestItemId: "i1", quantity: "5" }]);
  assert.equal(rest.statusAfter, "fulfilled");
});

test("nothing beyond the approved outstanding quantity can be issued", () => {
  assert.throws(() => planFulfillment(fulfil, [{ requestItemId: "i1", quantity: "16" }]), /only 15\.000 of Peanuts/);
  const partlyIssued = [{ ...fulfil[0], issuedMilli: 10000n }, fulfil[1]];
  assert.throws(() => planFulfillment(partlyIssued, [{ requestItemId: "i1", quantity: "6" }]), /only 5\.000/);
  assert.throws(() => planFulfillment(fulfil, [{ requestItemId: "i1", quantity: "0" }]), /above zero/);
  assert.throws(() => planFulfillment(fulfil, []), /at least one/);
  assert.throws(() => planFulfillment(fulfil, [{ requestItemId: "zzz", quantity: "1" }]), /does not belong/);
});

test("a fulfillment hash is stable for the same lines and changes with the quantities", () => {
  const id = "44444444-4444-4444-8444-444444444444";
  const l1 = parseFulfillLines([{ requestItemId: A, quantity: "10" }, { requestItemId: B, quantity: "2" }]);
  const l2 = parseFulfillLines([{ requestItemId: B, quantity: "2" }, { requestItemId: A, quantity: "10" }]);
  const l3 = parseFulfillLines([{ requestItemId: A, quantity: "11" }, { requestItemId: B, quantity: "2" }]);
  assert.equal(fulfillmentHash(id, A, "2026-12-19", "Hana", null, l1), fulfillmentHash(id, A, "2026-12-19", "Hana", null, l2));
  assert.notEqual(fulfillmentHash(id, A, "2026-12-19", "Hana", null, l1), fulfillmentHash(id, A, "2026-12-19", "Hana", null, l3));
});

test("approved requests nothing was issued for are 'awaiting fulfillment'", () => {
  assert.equal(stageOf("approved", false), "awaiting_fulfillment");
  assert.equal(stageOf("partially_approved", false), "awaiting_fulfillment");
  assert.equal(stageOf("approved", true), "approved");
  assert.equal(stageOf("pending", false), "pending");
});

test("security: only the operator role may create, cancel and confirm; founders need the right permissions", () => {
  const src = fs.readFileSync("src/lib/stock-requests/stock-requests.ts", "utf8");
  const body = (fn) => src.slice(src.indexOf(`export async function ${fn}`));
  assert.match(body("saveRequest").slice(0, 1500), /requireBusinessRole\(actor, input\.businessId, OPERATOR_ROLES/);
  assert.match(body("confirmReceipt").slice(0, 1500), /requireBusinessRole\(actor, input\.businessId, OPERATOR_ROLES/);
  assert.match(body("decideRequest").slice(0, 900), /"stock_requests\.decide"/);
  assert.match(body("fulfillRequest").slice(0, 1200), /"stock_requests\.fulfill"/);
  assert.match(src, /"stock_requests\.view"/);
  assert.match(src, /you cannot decide your own request/);
  // Approving or rejecting must never write stock movements; only fulfillRequest does.
  const decide = body("decideRequest");
  const decideOnly = decide.slice(0, decide.indexOf("// ---"));
  assert.equal(/inventoryStockMovements/.test(decideOnly), false);
  const inserts = src.match(/insert\(inventoryStockMovements\)/g) ?? [];
  assert.equal(inserts.length, 1);
  // No ledger posting from stock requests.
  assert.equal(/postJournalEntry|trustedSystemPosting/.test(src), false);
  // Founder phone numbers are never selected.
  assert.equal(/profiles\.phone|\.phone\b/.test(src), false);
});
