import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import {
  EXPENSE_APPROVAL_DECISIONS,
  EXPENSE_PAYMENT_METHODS,
  EXPENSE_PAYMENT_SOURCES,
  EXPENSE_STATUSES,
  FINANCE_DEFAULTS,
  FINANCIAL_ACCOUNT_TYPES,
  JOURNAL_ENTRY_STATUSES,
} from "../constants.ts";

const schemaSource = fs.readFileSync(
  path.resolve(import.meta.dirname, "../../../db/schema.ts"),
  "utf8",
);

test("FINANCE_DEFAULTS preserves ETB, 2 decimal places, 3 founder approvals, 1 share each, and Addis Ababa timezone", () => {
  assert.deepEqual(FINANCE_DEFAULTS, {
    currency: "ETB",
    decimalPlaces: 2,
    requiredFounderApprovals: 3,
    ownershipSharesPerFounder: 1,
    timezone: "Africa/Addis_Ababa",
  });
});

test("finance constants match Phase 2.1 enum values", () => {
  assert.deepEqual(EXPENSE_STATUSES, [
    "draft",
    "pending_approval",
    "rejected",
    "approved",
    "posted",
    "voided",
  ]);
  assert.deepEqual(EXPENSE_PAYMENT_METHODS, [
    "cash",
    "bank_transfer",
    "mobile_money",
    "other",
  ]);
  assert.deepEqual(EXPENSE_PAYMENT_SOURCES, [
    "company_account",
    "personal_funds",
  ]);
  assert.deepEqual(EXPENSE_APPROVAL_DECISIONS, [
    "pending",
    "approved",
    "rejected",
  ]);
  assert.deepEqual(JOURNAL_ENTRY_STATUSES, [
    "draft",
    "posted",
    "reversed",
  ]);
  assert.deepEqual(FINANCIAL_ACCOUNT_TYPES, [
    "cash",
    "bank",
    "mobile_wallet",
    "other",
  ]);
});

test("schema.ts defines all six Phase 2.1 pgEnum names", () => {
  for (const enumName of [
    "expense_status",
    "expense_payment_method",
    "expense_payment_source",
    "expense_approval_decision",
    "journal_entry_status",
    "financial_account_type",
  ]) {
    assert.match(schemaSource, new RegExp(`pgEnum\\(\\s*"${enumName}"`));
  }
});
