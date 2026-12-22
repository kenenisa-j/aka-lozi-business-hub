import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";

/**
 * A sales operator is refused by default. Only the files below may opt them in
 * (`allowSalesOperator: true` or a role list containing "sales_operator").
 * If you add a new opt-in, this test forces you to add the file here on purpose,
 * so a founder-only endpoint cannot be opened to operators by accident.
 */
const ALLOWED = new Set([
  "src/lib/communication/communication.ts",
  "src/lib/sales/products.ts",
  "src/lib/sales/sales.ts",
  "src/lib/stock-requests/stock-requests.ts",
  "src/lib/cash/shared.ts",
  "src/lib/reports/reports.ts",
  "src/lib/auth/authorization-core.ts", // the rule itself
  "src/db/schema.ts", // the role is declared in the enum list
]);

function walk(dir) {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) return entry.name === "__tests__" || entry.name === "node_modules" ? [] : walk(full);
    return /\.(ts|tsx)$/.test(entry.name) ? [full] : [];
  });
}

test("only the approved files can let a sales operator in", () => {
  const opened = walk("src")
    .map((f) => f.split(path.sep).join("/"))
    .filter((file) => {
      const text = fs.readFileSync(file, "utf8");
      return /allowSalesOperator\s*:\s*true/.test(text) || /\[[^\]]*["']sales_operator["'][^\]]*\]/.test(text);
    });
  const unexpected = opened.filter((f) => !ALLOWED.has(f));
  assert.deepEqual(unexpected, [], `These files open endpoints to sales operators: ${unexpected.join(", ")}`);
});

test("founder money, approvals and settings code never mentions the operator opt-in", () => {
  for (const dir of ["src/lib/finance", "src/lib/procurement", "src/app/api/businesses"]) {
    for (const file of walk(dir)) {
      const text = fs.readFileSync(file, "utf8");
      assert.equal(/allowSalesOperator/.test(text), false, `${file} must not opt sales operators in`);
    }
  }
});

test("product setup, prices and invitations are partner-only", () => {
  const products = fs.readFileSync("src/lib/sales/products.ts", "utf8");
  const invites = fs.readFileSync("src/lib/sales/operator-invites.ts", "utf8");
  // Every write goes through requireBusinessRole with the founder list.
  for (const fn of ["createSellableProduct", "setProductPrice", "updateSellableProduct", "listProductPrices"]) {
    const body = products.slice(products.indexOf(`export async function ${fn}`));
    assert.match(body.slice(0, 900), /requireBusinessRole\(actor, input\.businessId, FOUNDER_ROLES\)/, fn);
  }
  for (const fn of ["createOperatorInvite", "revokeOperatorInvite", "setOperatorStatus"]) {
    const body = invites.slice(invites.indexOf(`export async function ${fn}`));
    assert.match(body.slice(0, 700), /requireBusinessRole\(actor, input\.businessId, FOUNDER_ROLES\)/, fn);
  }
  for (const fn of ["listOperatorInvites", "listSalesOperators"]) {
    const body = invites.slice(invites.indexOf(`export async function ${fn}`));
    assert.match(body.slice(0, 400), /requireBusinessRole\(actor, businessId, FOUNDER_ROLES\)/, fn);
  }
  assert.match(products, /const FOUNDER_ROLES = \["partner"\] as const/);
});

test("sales: only operators record, only partners void or post costs, trusted posting stays in sales", () => {
  const sales = fs.readFileSync("src/lib/sales/sales.ts", "utf8");
  const slice = (fn) => sales.slice(sales.indexOf(`export async function ${fn}`));
  assert.match(slice("recordSale").slice(0, 1200), /"sales\.record"/);
  assert.match(slice("voidSale").slice(0, 1200), /requireBusinessRole\(actor, input\.businessId, FOUNDER_ROLES/);
  assert.match(slice("postPendingCosts").slice(0, 700), /requireBusinessRole\(actor, businessId, FOUNDER_ROLES\)/);
  assert.match(sales, /sales\.view_own/);
  // The ledger bypass is only passed by the sales module.
  const users = walk("src")
    .map((f) => f.split(path.sep).join("/"))
    .filter((f) => /trustedSystemPosting\s*:\s*true/.test(fs.readFileSync(f, "utf8")));
  assert.deepEqual(users, ["src/lib/cash/closings.ts", "src/lib/cash/handovers.ts", "src/lib/production/production.ts", "src/lib/sales/sales.ts"]);
});
