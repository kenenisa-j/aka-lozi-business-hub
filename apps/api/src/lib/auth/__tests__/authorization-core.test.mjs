import assert from "node:assert/strict";
import test from "node:test";

import {
  requireActiveMember,
  requireBusinessPermission,
  requireBusinessRole,
} from "../authorization-core.ts";

const actor = {
  userId: "11111111-1111-4111-8111-111111111111",
  requestId: "request-id",
};
const businessId = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";

const activePartner = {
  id: "membership-id",
  businessId,
  userId: actor.userId,
  role: "partner",
  ownershipShares: 1,
};

function makeExecutor(resultSets) {
  return {
    select() {
      const rows = resultSets.shift() ?? [];
      const query = {
        from() {
          return query;
        },
        where() {
          return query;
        },
        limit: async () => rows,
      };
      return query;
    },
  };
}

test("active membership is required and scoped to the requested business", async () => {
  assert.deepEqual(
    await requireActiveMember(
      actor,
      businessId,
      makeExecutor([[activePartner]]),
    ),
    activePartner,
  );

  await assert.rejects(
    requireActiveMember(actor, businessId, makeExecutor([[]])),
    /Forbidden: active business membership required/,
  );
});

test("role and permission checks reject unauthorized memberships", async () => {
  await assert.rejects(
    requireBusinessRole(
      actor,
      businessId,
      ["manager"],
      makeExecutor([[activePartner]]),
    ),
    /Forbidden: insufficient role/,
  );

  await assert.rejects(
    requireBusinessPermission(
      actor,
      businessId,
      "finance.view",
      makeExecutor([[activePartner], []]),
    ),
    /Forbidden: missing permission/,
  );

  assert.deepEqual(
    await requireBusinessPermission(
      actor,
      businessId,
      "finance.view",
      makeExecutor([[activePartner], [{ permissionKey: "finance.view" }]]),
    ),
    activePartner,
  );
});
