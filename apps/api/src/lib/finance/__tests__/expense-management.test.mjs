import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import { calculateExpenseLineTotal } from "../money.ts";

const serviceSource = fs.readFileSync(
  path.resolve(import.meta.dirname, "../expense-management.ts"),
  "utf8",
);

test("expense-management uses transactional locking, permissions, and audit logging", () => {
  assert.match(serviceSource, /requireBusinessPermission\(/);
  assert.match(serviceSource, /requireActiveMember\(/);
  assert.match(serviceSource, /writeAuditLog\(/);
  assert.match(serviceSource, /\.for\("update"\)/);
  assert.match(serviceSource, /calculateExpenseLineTotal/);
});

test("expense-management enforces 900 ETB exact decimal-safe line calculation", () => {
  assert.equal(calculateExpenseLineTotal("3", "300.00"), "900.00");
  assert.equal(calculateExpenseLineTotal("1.500", "200.00"), "300.00");
});

test("all new /api/v1 expense, item, financial-account, and category routes exist", () => {
  const apiRoot = path.resolve(
    import.meta.dirname,
    "../../../app/api/v1/businesses/[businessId]",
  );
  const expectedFiles = [
    "expenses/route.ts",
    "expenses/[expenseId]/route.ts",
    "expenses/[expenseId]/items/route.ts",
    "expenses/[expenseId]/items/[itemId]/route.ts",
    "financial-accounts/route.ts",
    "financial-accounts/[accountId]/route.ts",
    "expense-categories/route.ts",
    "expense-categories/[categoryId]/route.ts",
  ];
  for (const rel of expectedFiles) {
    assert.ok(
      fs.existsSync(path.join(apiRoot, rel)),
      `Missing expected route file: ${rel}`,
    );
  }
});
