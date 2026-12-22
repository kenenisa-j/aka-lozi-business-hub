import assert from "node:assert/strict";
import fs from "node:fs";
import test from "node:test";
import { balance, closingHash, confirmationOutcome, dayFigures, handoverHash, lateChanges, reconcileCash, requiresExplanation } from "../cash-rules.ts";

const sale = (id, method, cents, status = "confirmed") => ({ id, saleNumber: 1, paymentMethod: method, amountMinor: BigInt(cents), status, soldAt: "2026-12-19T08:00:00Z" });

test("totals by payment method, with voided sales left out of revenue", () => {
  const f = dayFigures([sale("a", "cash", 200000), sale("b", "bank_transfer", 100000), sale("c", "mobile_money", 50000), sale("d", "cash", 30000, "voided")]);
  assert.equal(f.totalMinor, 350000n);
  assert.equal(f.cashMinor, 200000n);
  assert.equal(f.transferMinor, 100000n);
  assert.equal(f.mobileMinor, 50000n);
  assert.equal(f.salesCount, 3);
  assert.equal(f.voidedCount, 1);
  assert.equal(f.voidedMinor, 30000n);
});

test("expected cash is the cash sales; a 150 ETB shortage is reported as one", () => {
  const f = dayFigures([sale("a", "cash", 200000), sale("b", "bank_transfer", 100000), sale("c", "mobile_money", 50000)]);
  const r = reconcileCash(f.cashMinor, 185000n);
  assert.equal(r.differenceMinor, -15000n);
  assert.equal(r.outcome, "shortage");
  assert.equal(requiresExplanation(r.differenceMinor), true);
});

test("overage and balanced outcomes", () => {
  assert.equal(reconcileCash(1000n, 1500n).outcome, "overage");
  const b = reconcileCash(1000n, 1000n);
  assert.equal(b.outcome, "balanced");
  assert.equal(requiresExplanation(b.differenceMinor), false);
});

test("late sales and later voids are found, never merged", () => {
  const snapshot = [{ saleId: "a", status: "confirmed" }, { saleId: "b", status: "confirmed" }];
  const now = [sale("a", "cash", 100), sale("b", "cash", 100, "voided"), sale("c", "cash", 100)];
  const c = lateChanges(snapshot, now);
  assert.equal(c.changed, true);
  assert.deepEqual(c.late.map((s) => s.id), ["c"]);
  assert.deepEqual(c.voidedSince.map((s) => s.id), ["b"]);
  assert.equal(lateChanges(snapshot, [sale("a", "cash", 1), sale("b", "cash", 1)]).changed, false);
});

test("outstanding cash: 3,000 collected, 1,000 + 1,200 confirmed = 800 left; pending is not deducted", () => {
  const b = balance({ collectedMinor: 300000n, confirmedMinor: 220000n, pendingMinor: 30000n, disputedMinor: 0n, adjustmentMinor: 0n });
  assert.equal(b.outstandingMinor, 80000n);
  assert.equal(b.pendingMinor, 30000n);
});

test("an authorized adjustment moves the outstanding amount, a pending handover does not", () => {
  const base = { collectedMinor: 100000n, confirmedMinor: 0n, disputedMinor: 0n };
  assert.equal(balance({ ...base, pendingMinor: 50000n, adjustmentMinor: 0n }).outstandingMinor, 100000n);
  assert.equal(balance({ ...base, pendingMinor: 0n, adjustmentMinor: -15000n }).outstandingMinor, 85000n);
});

test("a founder who receives less than declared makes a partial confirmation", () => {
  const o = confirmationOutcome(100000n, 90000n);
  assert.equal(o.status, "partially_confirmed");
  assert.equal(o.differenceMinor, -10000n);
  assert.equal(o.unconfirmedMinor, 10000n);
  assert.equal(confirmationOutcome(100000n, 100000n).status, "confirmed");
  const over = confirmationOutcome(100000n, 105000n);
  assert.equal(over.status, "confirmed");
  assert.equal(over.overageMinor, 5000n);
  assert.throws(() => confirmationOutcome(1n, -1n), /negative/);
});

test("hashes change with any detail", () => {
  assert.notEqual(closingHash("a", "2026-12-19", 100n, null, null), closingHash("a", "2026-12-19", 101n, null, null));
  assert.equal(closingHash("a", "2026-12-19", 100n, "x", null), closingHash("a", "2026-12-19", 100n, "x", null));
  assert.notEqual(handoverHash("a", "f", 100n, "t", null, null, null), handoverHash("a", "f", 200n, "t", null, null, null));
});

test("security: who may do what in the cash and report code", () => {
  const closings = fs.readFileSync("src/lib/cash/closings.ts", "utf8");
  const handovers = fs.readFileSync("src/lib/cash/handovers.ts", "utf8");
  const reports = fs.readFileSync("src/lib/reports/reports.ts", "utf8");
  const body = (src, fn) => src.slice(src.indexOf(`export async function ${fn}`));
  assert.match(body(closings, "saveClosing").slice(0, 1800), /requireBusinessRole\(actor, input\.businessId, OPERATOR_ROLES/);
  assert.match(body(closings, "reviewClosing").slice(0, 1200), /"closing\.review"/);
  assert.match(body(closings, "authorizeAdjustment").slice(0, 900), /"closing\.adjust"/);
  assert.match(body(handovers, "saveHandover").slice(0, 2500), /requireBusinessRole\(actor, input\.businessId, OPERATOR_ROLES/);
  assert.match(body(handovers, "confirmHandover").slice(0, 900), /"handover\.confirm"/);
  assert.match(handovers, /you cannot confirm your own handover/);
  assert.match(handovers, /receivingFounderId !== actor\.userId/);
  assert.match(closings, /you cannot review your own closing/);
  // Closing a day and confirming cash are the only places that post to the ledger, each once and by key.
  assert.equal((closings.match(/postJournalEntryInTransaction\(/g) ?? []).length, 1);
  assert.equal((handovers.match(/postJournalEntryInTransaction\(/g) ?? []).length, 1);
  assert.match(closings, /idempotencyKey: `closing-adjust:\$\{c\.id\}`/);
  assert.match(handovers, /idempotencyKey: `handover-confirm:\$\{h\.id\}`/);
  // Submitting a closing or a handover never posts.
  assert.equal(/postJournalEntry/.test(body(closings, "saveClosing").split("// ----")[0] ?? ""), false);
  // Reports only read.
  assert.equal(/\.(insert|update|delete)\(|INSERT INTO|UPDATE [a-z_]+ SET|DELETE FROM|postJournalEntry/i.test(reports), false);
  // Reports gate every section by role.
  assert.match(reports, /Forbidden: only founders can see money and cash reports/);
  assert.match(reports, /reports\.view_own/);
  // No founder phone numbers anywhere in these services.
  for (const src of [closings, handovers, reports]) assert.equal(/\.phone\b|profiles\.phone|p\.phone/.test(src), false);
});
