import assert from "node:assert/strict";
import test from "node:test";
import {
  isIdenticalApprovalDecision,
  resolveApprovalRoundDecision,
} from "../approval-rules.ts";

test("three approvals are required to complete an approval round", () => {
  assert.equal(resolveApprovalRoundDecision(["approved", "approved"]), null);
  assert.equal(
    resolveApprovalRoundDecision(["approved", "approved", "pending"]),
    null,
  );
  assert.equal(
    resolveApprovalRoundDecision(["approved", "approved", "approved"]),
    "approved",
  );
});

test("a rejection completes the round immediately and cannot be outvoted", () => {
  assert.equal(
    resolveApprovalRoundDecision(["approved", "rejected", "pending"]),
    "rejected",
  );
  assert.equal(
    resolveApprovalRoundDecision(["approved", "approved", "rejected"]),
    "rejected",
  );
});

test("only an identical decision and comment is idempotent", () => {
  assert.equal(
    isIdenticalApprovalDecision("approved", "looks good", "approved", "looks good"),
    true,
  );
  assert.equal(
    isIdenticalApprovalDecision("approved", "looks good", "approved", null),
    false,
  );
  assert.equal(
    isIdenticalApprovalDecision("approved", null, "rejected", null),
    false,
  );
});
