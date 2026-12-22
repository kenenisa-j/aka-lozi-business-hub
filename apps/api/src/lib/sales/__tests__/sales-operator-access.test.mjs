import assert from "node:assert/strict";
import test from "node:test";

import {
  requireActiveMember,
  requireBusinessPermission,
  requireBusinessRole,
} from "../../auth/authorization-core.ts";
import {
  cleanLabel,
  currentPrice,
  generateInviteCode,
  hashInviteCode,
  inviteStatus,
  normalizeInviteCode,
  normalizePrice,
} from "../sales-rules.ts";

const actor = { userId: "11111111-1111-4111-8111-111111111111", requestId: "r" };
const businessId = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const operator = { id: "m", businessId, userId: actor.userId, role: "sales_operator", ownershipShares: 0 };
const partner = { ...operator, role: "partner", ownershipShares: 1 };

function executor(...resultSets) {
  const sets = [...resultSets];
  return {
    select() {
      const rows = sets.shift() ?? [];
      const query = {
        from: () => query,
        where: () => query,
        limit: async () => rows,
      };
      return query;
    },
  };
}

// ------------------------------------------------------------ access control

test("a sales operator is refused everywhere by default", async () => {
  await assert.rejects(
    requireActiveMember(actor, businessId, executor([operator])),
    /Forbidden: not available for your role/,
  );
  // Even with a permission row, a route that did not opt in still refuses.
  await assert.rejects(
    requireBusinessPermission(actor, businessId, "expenses.view", executor([operator], [{ permissionKey: "expenses.view" }])),
    /Forbidden: not available for your role/,
  );
  await assert.rejects(
    requireBusinessRole(actor, businessId, ["partner", "manager"], executor([operator])),
    /Forbidden: not available for your role/,
  );
});

test("a route may let a sales operator in only by saying so, and permissions still apply", async () => {
  assert.deepEqual(
    await requireActiveMember(actor, businessId, executor([operator]), { allowSalesOperator: true }),
    operator,
  );
  assert.deepEqual(
    await requireBusinessPermission(
      actor,
      businessId,
      "products.view",
      executor([operator], [{ permissionKey: "products.view" }]),
      { allowSalesOperator: true },
    ),
    operator,
  );
  // Allowed in, but without the permission row they are still refused.
  await assert.rejects(
    requireBusinessPermission(actor, businessId, "finance.view", executor([operator], []), {
      allowSalesOperator: true,
    }),
    /Forbidden: missing permission "finance.view"/,
  );
});

test("partner-only routes refuse a sales operator", async () => {
  await assert.rejects(
    requireBusinessRole(actor, businessId, ["partner"], executor([operator])),
    /Forbidden/,
  );
  assert.deepEqual(await requireBusinessRole(actor, businessId, ["partner"], executor([partner])), partner);
});

test("existing roles are unaffected", async () => {
  for (const role of ["partner", "manager", "accountant", "staff"]) {
    const member = { ...partner, role };
    assert.deepEqual(await requireActiveMember(actor, businessId, executor([member])), member);
  }
});

// -------------------------------------------------------------------- prices

test("prices are exact, positive and have at most two decimals", () => {
  assert.equal(normalizePrice("150"), "150.00");
  assert.equal(normalizePrice(" 99.5 "), "99.50");
  assert.equal(normalizePrice("0.01"), "0.01");
  for (const bad of ["0", "0.00", "-5", "abc", "1.234", "", "1,000", "1e3"]) {
    assert.throws(() => normalizePrice(bad), /price/);
  }
});

test("the current price is the newest one already in effect", () => {
  const rows = [
    { price: "100.00", effectiveFrom: new Date("2026-01-01T00:00:00Z") },
    { price: "120.00", effectiveFrom: new Date("2026-06-01T00:00:00Z") },
    { price: "999.00", effectiveFrom: new Date("2027-01-01T00:00:00Z") },
  ];
  assert.equal(currentPrice(rows, new Date("2026-12-19T00:00:00Z"))?.price, "120.00");
  assert.equal(currentPrice(rows, new Date("2025-12-19T00:00:00Z")), null);
});

test("labels are trimmed and limited", () => {
  assert.equal(cleanLabel("  Peanut   butter ", "the name", 120), "Peanut butter");
  assert.throws(() => cleanLabel("   ", "the name", 120), /1 to 120/);
  assert.throws(() => cleanLabel("x".repeat(41), "the size", 40), /1 to 40/);
});

// --------------------------------------------------------------- invitations

test("invitation codes are readable, hashed, and typed loosely", () => {
  const code = generateInviteCode();
  assert.match(code, /^AK-[A-Z2-9]{5}-[A-Z2-9]{5}$/);
  assert.doesNotMatch(code, /[01OI]/);
  assert.equal(normalizeInviteCode("ak 7qxm2-h9kdp"), "AK7QXM2H9KDP");
  assert.equal(hashInviteCode("AK-7QXM2-H9KDP"), hashInviteCode("ak7qxm2 h9kdp"));
  assert.notEqual(hashInviteCode("AK-7QXM2-H9KDP"), hashInviteCode("AK-7QXM2-H9KDQ"));
  assert.match(hashInviteCode(code), /^[0-9a-f]{64}$/);
  const many = new Set(Array.from({ length: 500 }, generateInviteCode));
  assert.equal(many.size, 500);
});

test("an invitation is usable only while active", () => {
  const now = new Date("2026-12-19T12:00:00Z");
  const base = { acceptedAt: null, revokedAt: null, expiresAt: new Date("2026-12-25T00:00:00Z") };
  assert.equal(inviteStatus(base, now), "active");
  assert.equal(inviteStatus({ ...base, expiresAt: new Date("2026-12-19T11:59:00Z") }, now), "expired");
  assert.equal(inviteStatus({ ...base, revokedAt: new Date() }, now), "revoked");
  assert.equal(inviteStatus({ ...base, acceptedAt: new Date() }, now), "accepted");
});

// ------------------------------------------------------------------- lockout

import { AttemptLimiter, describeWait } from "../sales-rules.ts";

const MIN = 60 * 1000;
const limiter = () => new AttemptLimiter({ maxFailures: 5, windowMs: 15 * MIN, lockMs: 15 * MIN, maxLockMs: 24 * 60 * MIN });

test("five wrong codes lock that person out, and the lock grows on repeat", () => {
  const l = limiter();
  const t0 = 1_000_000;
  for (let i = 0; i < 4; i++) l.recordFailure("u", t0 + i);
  assert.equal(l.retryAfterMs("u", t0 + 10), 0);
  l.recordFailure("u", t0 + 5);
  assert.equal(l.retryAfterMs("u", t0 + 6) > 14 * MIN, true);
  assert.equal(l.retryAfterMs("u", t0 + 15 * MIN + 10), 0);
  // Second lockout is four times longer (1 hour).
  for (let i = 0; i < 5; i++) l.recordFailure("u", t0 + 20 * MIN + i);
  const second = l.retryAfterMs("u", t0 + 20 * MIN + 10);
  assert.equal(second > 59 * MIN && second <= 60 * MIN, true);
});

test("failures spread over more than the window do not lock", () => {
  const l = limiter();
  for (let i = 0; i < 20; i++) l.recordFailure("u", i * 5 * MIN);
  assert.equal(l.retryAfterMs("u", 20 * 5 * MIN), 0);
});

test("one person's lockout does not affect another, and success clears the slate", () => {
  const l = limiter();
  for (let i = 0; i < 5; i++) l.recordFailure("a", 1000 + i);
  assert.equal(l.retryAfterMs("b", 2000), 0);
  assert.equal(l.retryAfterMs("a", 2000) > 0, true);
  l.reset("a");
  assert.equal(l.retryAfterMs("a", 2000), 0);
});

test("lockout waits are described in plain words", () => {
  assert.equal(describeWait(1 * MIN), "1 minute");
  assert.equal(describeWait(14 * MIN + 1), "15 minutes");
  assert.equal(describeWait(90 * MIN), "2 hours");
});
