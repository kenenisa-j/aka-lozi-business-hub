import assert from "node:assert/strict";
import test from "node:test";

function calculateOwnershipPercentage(shares, totalShares) {
  if (shares < 0 || totalShares <= 0) return 0;
  return Number(((shares / totalShares) * 100).toFixed(2));
}

function assertTotalOwnershipShares(shares, expectedTotal = 3) {
  if (shares.some((s) => !Number.isInteger(s) || s < 0)) {
    throw new Error("Ownership shares must be non-negative integers");
  }
  const total = shares.reduce((sum, s) => sum + s, 0);
  if (total !== expectedTotal) {
    throw new Error(
      `Ownership invariant violated: total shares must equal ${expectedTotal} (got ${total})`,
    );
  }
}

/**
 * Mirrors the PostgreSQL `enforce_business_ownership_invariant()` trigger logic
 * for unit-level verification of all 8 ownership scenarios.
 * Note: Actual PostgreSQL deferred-trigger execution requires a live test DB.
 */
function assertBusinessOwnershipInvariant(businesses, members, affectedBusinessIds) {
  for (const businessId of affectedBusinessIds) {
    const biz = businesses.find((b) => b.id === businessId);
    if (!biz) continue;

    const bizMembers = members.filter((m) => m.businessId === businessId);
    const activeMembers = bizMembers.filter((m) => m.status === "active");

    const activePartners = activeMembers.filter((m) => m.role === "partner");
    const activePartnersWithOneShare = activePartners.filter(
      (m) => m.ownershipShares === 1,
    );
    const totalActiveShares = activeMembers.reduce(
      (sum, m) => sum + m.ownershipShares,
      0,
    );
    const activeNonPartnerShareholders = activeMembers.filter(
      (m) => m.role !== "partner" && m.ownershipShares !== 0,
    );

    if (activeNonPartnerShareholders.length > 0) {
      throw new Error(
        `Ownership invariant violated for business ${businessId}: active non-partner members must have 0 shares`,
      );
    }

    if (
      activePartners.length !== 3 ||
      activePartnersWithOneShare.length !== 3 ||
      totalActiveShares !== 3
    ) {
      throw new Error(
        `Ownership invariant violated for business ${businessId}: must have 3 active partners with 1 share each`,
      );
    }
  }
}

function makeThreeFounders(businessId = "biz-1") {
  return [
    { businessId, userId: "u1", role: "partner", ownershipShares: 1, status: "active" },
    { businessId, userId: "u2", role: "partner", ownershipShares: 1, status: "active" },
    { businessId, userId: "u3", role: "partner", ownershipShares: 1, status: "active" },
  ];
}

test("equal 1-share ownership yields identical display percentages for all 3 founders", () => {
  const shares = [1, 1, 1];
  assertTotalOwnershipShares(shares, 3);
  const percentages = shares.map((s) => calculateOwnershipPercentage(s, 3));
  assert.deepEqual(percentages, [33.33, 33.33, 33.33]);
});

test("assertTotalOwnershipShares rejects unauthorized share totals or fractional shares", () => {
  assert.throws(() => assertTotalOwnershipShares([1, 1, 2], 3));
  assert.throws(() => assertTotalOwnershipShares([1, 1], 3));
  assert.throws(() => assertTotalOwnershipShares([1.5, 1.5], 3));
  assert.throws(() => assertTotalOwnershipShares([-1, 2, 2], 3));
});

test("invalid share or total returns 0%", () => {
  assert.equal(calculateOwnershipPercentage(-1, 3), 0);
  assert.equal(calculateOwnershipPercentage(1, 0), 0);
});

test("1. three active founders with one share each succeed", () => {
  const businesses = [{ id: "biz-1", status: "active" }];
  const members = makeThreeFounders("biz-1");
  assert.doesNotThrow(() =>
    assertBusinessOwnershipInvariant(businesses, members, ["biz-1"]),
  );
});

test("2. two active founders fail", () => {
  const businesses = [{ id: "biz-1", status: "active" }];
  const members = makeThreeFounders("biz-1").slice(0, 2);
  assert.throws(() =>
    assertBusinessOwnershipInvariant(businesses, members, ["biz-1"]),
  );
});

test("3. one founder holding two shares fails", () => {
  const businesses = [{ id: "biz-1", status: "active" }];
  const members = [
    { businessId: "biz-1", userId: "u1", role: "partner", ownershipShares: 2, status: "active" },
    { businessId: "biz-1", userId: "u2", role: "partner", ownershipShares: 1, status: "active" },
    { businessId: "biz-1", userId: "u3", role: "partner", ownershipShares: 0, status: "active" },
  ];
  assert.throws(() =>
    assertBusinessOwnershipInvariant(businesses, members, ["biz-1"]),
  );
});

test("4. four active founders fail", () => {
  const businesses = [{ id: "biz-1", status: "active" }];
  const members = [
    ...makeThreeFounders("biz-1"),
    { businessId: "biz-1", userId: "u4", role: "partner", ownershipShares: 1, status: "active" },
  ];
  assert.throws(() =>
    assertBusinessOwnershipInvariant(businesses, members, ["biz-1"]),
  );
});

test("5. active non-partner holding shares fails", () => {
  const businesses = [{ id: "biz-1", status: "active" }];
  const members = [
    ...makeThreeFounders("biz-1"),
    { businessId: "biz-1", userId: "u4", role: "manager", ownershipShares: 1, status: "active" },
  ];
  assert.throws(() =>
    assertBusinessOwnershipInvariant(businesses, members, ["biz-1"]),
  );
});

test("6. deactivating a founder without replacing them fails", () => {
  const businesses = [{ id: "biz-1", status: "active" }];
  const members = makeThreeFounders("biz-1");
  members[2].status = "suspended";
  assert.throws(() =>
    assertBusinessOwnershipInvariant(businesses, members, ["biz-1"]),
  );
});

test("7. moving a membership validates both old and new businesses", () => {
  const businesses = [
    { id: "biz-1", status: "active" },
    { id: "biz-2", status: "active" },
  ];
  const members = [...makeThreeFounders("biz-1"), ...makeThreeFounders("biz-2")];
  // Move one founder from biz-1 to biz-2 -> both biz-1 (2 partners) and biz-2 (4 partners) fail.
  members[0].businessId = "biz-2";
  assert.throws(
    () => assertBusinessOwnershipInvariant(businesses, members, ["biz-1"]),
    /biz-1/,
  );
  assert.throws(
    () => assertBusinessOwnershipInvariant(businesses, members, ["biz-2"]),
    /biz-2/,
  );
  assert.throws(() =>
    assertBusinessOwnershipInvariant(businesses, members, ["biz-1", "biz-2"]),
  );
});

test("8. business deactivation (archived) cannot bypass the ownership invariant", () => {
  const businesses = [{ id: "biz-1", status: "archived" }];
  const members = makeThreeFounders("biz-1").slice(0, 2);
  assert.throws(() =>
    assertBusinessOwnershipInvariant(businesses, members, ["biz-1"]),
  );
});
