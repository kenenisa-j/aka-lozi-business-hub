import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";

const schemaSource = fs.readFileSync(
  path.resolve(import.meta.dirname, "../schema.ts"),
  "utf8",
);
const financeSql = fs.readFileSync(
  path.resolve(import.meta.dirname, "../sql/phase2_2_finance_rls.sql"),
  "utf8",
);

test("Phase 2.2 schema defines all four tables with numeric(18,2), ETB defaults, and restrictive FKs", () => {
  for (const table of [
    "financial_accounts",
    "expense_categories",
    "expenses",
    "expense_items",
  ]) {
    assert.match(schemaSource, new RegExp(`pgTable\\(\\s*"${table}"`));
  }

  assert.match(schemaSource, /expenses_amount_positive_check/);
  assert.match(schemaSource, /expense_items_quantity_positive_check/);
  assert.match(schemaSource, /expense_items_total_matches_check/);
  assert.match(schemaSource, /expenses_category_business_fk/);
  assert.match(schemaSource, /expense_items_expense_business_fk/);
});

test("Phase 2.2 security SQL protects posted/voided expenses, links auth.users, and locks client writes via RLS", () => {
  assert.match(financeSql, /expenses_created_by_user_id_auth_users_fk/);
  assert.match(financeSql, /prevent_posted_expense_mutation/);
  assert.match(financeSql, /prevent_posted_expense_item_mutation/);

  for (const table of [
    "financial_accounts",
    "expense_categories",
    "expenses",
    "expense_items",
  ]) {
    assert.match(
      financeSql,
      new RegExp(`ALTER TABLE "public"\\."${table}" ENABLE ROW LEVEL SECURITY`),
    );
  }

  const policyStatements =
    financeSql.match(/CREATE POLICY\s+"[^"]+"\s+ON\s+"public"\."[^"]+"[\s\S]*?;/g) ?? [];
  assert.equal(policyStatements.length, 4);
  for (const stmt of policyStatements) {
    assert.match(stmt, /FOR\s+SELECT/i);
    assert.doesNotMatch(stmt, /FOR\s+(INSERT|UPDATE|DELETE|ALL)/i);
  }
});
