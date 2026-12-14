import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";

const apiRoot = path.resolve(import.meta.dirname, "../../../");
const schema = fs.readFileSync(path.join(apiRoot, "src/db/schema.ts"), "utf8");
const migration = fs.readFileSync(
  path.join(apiRoot, "drizzle/0007_expense_approval_workflow_security.sql"),
  "utf8",
);
const workflow = fs.readFileSync(
  path.join(apiRoot, "src/lib/finance/expense-approvals.ts"),
  "utf8",
);
const decisionRoute = fs.readFileSync(
  path.join(
    apiRoot,
    "src/app/api/v1/businesses/[businessId]/expenses/[expenseId]/approve/route.ts",
  ),
  "utf8",
);

test("approval schema binds decisions to the same round, revision, and business", () => {
  assert.match(schema, /pgTable\(\s*"expense_approval_rounds"/);
  assert.match(schema, /pgTable\(\s*"expense_approvals"/);
  assert.match(schema, /expense_approval_rounds_expense_business_fk/);
  assert.match(
    schema,
    /expense_approvals_round_business_expense_revision_fk/,
  );
  assert.match(schema, /expense_approvals_round_founder_idx/);
  assert.match(migration, /ON DELETE RESTRICT/);
  assert.match(migration, /expense_approval_rounds_submitted_by_auth_users_fk/);
  assert.match(migration, /expense_approvals_founder_auth_users_fk/);
});

test("submission and decisions are serialized and derive founder identity from auth", () => {
  assert.match(workflow, /requireBusinessRole\(actor, businessId, \["partner"\]/);
  assert.match(workflow, /\.for\("update"\)/);
  assert.match(workflow, /founder\.userId === expense\.createdByUserId/);
  assert.match(workflow, /expenseApprovals\.founderUserId, actor\.userId/);
  assert.match(workflow, /expense\.revisionNumber !== round\.revisionNumber/);
  assert.doesNotMatch(decisionRoute, /founderUserId|actorUserId|approverId/);
  assert.match(decisionRoute, /\.strict\(\)/);
});

test("database migration enforces exactly three records, immutable decisions, audit-safe history, and RLS", () => {
  assert.match(migration, /DEFERRABLE INITIALLY DEFERRED/);
  assert.match(migration, /must have exactly three records/);
  assert.match(migration, /A pending approval may be decided exactly once/);
  assert.match(migration, /Expense approval decisions are retained permanently/);
  assert.match(migration, /supersede_stale_expense_approval_rounds/);
  assert.match(migration, /expense_items_revision_guard/);
  assert.match(migration, /ENABLE ROW LEVEL SECURITY/);

  const policies =
    migration.match(/CREATE POLICY\s+"[^"]+"\s+ON\s+"public"\."[^"]+"[\s\S]*?;/g) ??
    [];
  assert.equal(policies.length, 2);
  assert.ok(policies.every((policy) => /FOR SELECT/i.test(policy)));
  assert.ok(
    policies.every(
      (policy) => !/FOR\s+(INSERT|UPDATE|DELETE|ALL)/i.test(policy),
    ),
  );
});
