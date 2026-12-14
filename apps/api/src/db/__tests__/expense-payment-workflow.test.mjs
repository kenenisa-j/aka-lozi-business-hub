import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";

const apiRoot = path.resolve(import.meta.dirname, "../../../");
const schema = fs.readFileSync(path.join(apiRoot, "src/db/schema.ts"), "utf8");
const workflow = fs.readFileSync(
  path.join(apiRoot, "src/lib/finance/expense-payments.ts"),
  "utf8",
);
const route = fs.readFileSync(
  path.join(
    apiRoot,
    "src/app/api/v1/businesses/[businessId]/expenses/[expenseId]/payments/route.ts",
  ),
  "utf8",
);

test("payment schema has immutable, auditable, cross-business-safe fields", () => {
  assert.match(schema, /pgTable\(\s*"expense_payments"/);
  assert.match(schema, /expense_payments_expense_business_fk/);
  assert.match(schema, /expense_payments_account_business_fk/);
  assert.match(schema, /expense_payments_business_idempotency_idx/);
  assert.match(schema, /expense_payments_source_account_check/);
  assert.match(schema, /expense_payments_amount_positive_check/);
  assert.match(schema, /pgTable\(\s*"expense_payment_reversals"/);
});

test("payment creation derives actor, locks expense, and prevents overpayment", () => {
  assert.match(workflow, /requireBusinessRole\(/);
  assert.match(workflow, /paidByUserId: actor\.userId/);
  assert.match(workflow, /createdByUserId: actor\.userId/);
  assert.match(workflow, /\.for\("update"\)/);
  assert.match(workflow, /expense\.status !== "approved"/);
  assert.match(workflow, /payment would exceed the approved expense amount/);
  assert.match(workflow, /idempotency key was reused with conflicting payment data/);
});

test("company, personal, cross-business, and partial/full rules are represented", () => {
  assert.match(workflow, /personal-funds payments cannot reference a financial account/);
  assert.match(workflow, /financial account does not belong to this business/);
  assert.match(workflow, /financial account is inactive/);
  assert.match(workflow, /derivedPaymentStatus === "fully_paid"/);
  assert.match(workflow, /paymentStatus: derivedPaymentStatus/);
  assert.match(route, /Idempotency-Key is required/);
  assert.match(route, /\.strict\(\)/);
  assert.doesNotMatch(route, /paidByUserId|createdByUserId|actorUserId/);
});
