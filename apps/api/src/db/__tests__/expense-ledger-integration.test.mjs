import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";

const apiRoot = path.resolve(import.meta.dirname, "../../../");
const migration = fs.readFileSync(
  path.join(apiRoot, "drizzle/0012_expense_ledger_integration.sql"),
  "utf8",
);
const schema = fs.readFileSync(path.join(apiRoot, "src/db/schema.ts"), "utf8");
const expenseLedger = fs.readFileSync(
  path.join(apiRoot, "src/lib/finance/expense-ledger.ts"),
  "utf8",
);
const expenseApprovals = fs.readFileSync(
  path.join(apiRoot, "src/lib/finance/expense-approvals.ts"),
  "utf8",
);
const reimbursements = fs.readFileSync(
  path.join(apiRoot, "src/lib/finance/expense-reimbursements.ts"),
  "utf8",
);

test("allocation snapshots bind all three founders to the approved revision", () => {
  assert.match(schema, /pgTable\(\s*"expense_allocations"/);
  assert.match(schema, /expense_allocations_round_order_idx/);
  assert.match(migration, /expense_allocations_approval_revision_fk/);
  assert.match(migration, /expense_allocations_insert_guard/);
  assert.match(migration, /expense_allocations_append_only/);
  assert.match(migration, /allocation_count <> 3/);
  assert.match(migration, /allocation_total <> target_expense\."amount"/);
  assert.match(migration, /expenses_allocation_snapshot_consistency/);
  assert.match(expenseApprovals, /createEqualExpenseAllocations/);
});

test("funding treatment is approval-bound and expense recognition requires a posted journal", () => {
  assert.match(migration, /expense_approval_rounds_funding_immutability/);
  assert.match(migration, /expense_approval_rounds_funding_snapshot_guard/);
  assert.match(migration, /expenses_approval_requires_recognition_entry/);
  assert.match(migration, /expense_payments_funding_treatment_guard/);
  assert.match(migration, /Payment source conflicts with the approved funding treatment/i);
  assert.match(
    expenseApprovals,
    /recognizeApprovedExpenseInTransaction\(\s*tx,\s*actor,/,
  );
  assert.match(expenseLedger, /sourceEvent: \{ type: "expense_recognition"/);
});

test("payment and reversal journal entries are exact, balanced, and append-only", () => {
  assert.match(migration, /expense_payments_require_journal_entry/);
  assert.match(migration, /expense_payment_reversals_require_journal_entry/);
  assert.match(migration, /expense_payment_reversals_reimbursement_balance_guard/);
  assert.match(
    migration,
    /Historical payment reversals without ledger entries must be reconciled first/,
  );
  assert.match(
    expenseLedger,
    /historical payment reversals without ledger entries must be reconciled/,
  );
  assert.match(expenseLedger, /postExpensePaymentReversalInTransaction/);
  assert.match(expenseLedger, /reverseJournalLinesByAmount/);
});

test("reimbursement settlements and reversals stay founder-scoped and auditable", () => {
  assert.match(migration, /founder_reimbursement_payments_insert_guard/);
  assert.match(migration, /founder_reimbursement_payments_append_only/);
  assert.match(migration, /founder_reimbursement_payment_reversals_insert_guard/);
  assert.match(migration, /founder_reimbursement_payment_reversals_append_only/);
  assert.match(migration, /founder_reimbursement_payments_actor_auth_users_fk/);
  assert.match(migration, /founder_reimbursement_payment_reversals_actor_auth_users_fk/);
  assert.match(reimbursements, /founder_reimbursement\.pay/);
  assert.match(reimbursements, /expense\.reimbursement_reversed/);
  assert.match(reimbursements, /writeAuditLog\([\s\S]*?\n\s*tx,/);
});

test("new tables are readable only through finance-viewer RLS policies", () => {
  assert.match(migration, /expense_allocations_select_finance_viewer/);
  assert.match(migration, /founder_reimbursement_payments_select_finance_viewer/);
  assert.match(migration, /founder_reimbursement_reversals_select_finance_viewer/);
  assert.doesNotMatch(migration, /CREATE POLICY[^;]+FOR (INSERT|UPDATE|DELETE)/);
});
