import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";

const apiRoot = path.resolve(import.meta.dirname, "../../../");
const schema = fs.readFileSync(path.join(apiRoot, "src/db/schema.ts"), "utf8");
const ledger = fs.readFileSync(
  path.join(apiRoot, "src/lib/finance/ledger.ts"),
  "utf8",
);
const migration = fs.readFileSync(
  path.join(apiRoot, "drizzle/0011_clever_phil_sheldon.sql"),
  "utf8",
);
const journalRoute = fs.readFileSync(
  path.join(
    apiRoot,
    "src/app/api/v1/businesses/[businessId]/journal-entries/route.ts",
  ),
  "utf8",
);
const chartRoute = fs.readFileSync(
  path.join(
    apiRoot,
    "src/app/api/v1/businesses/[businessId]/chart-of-accounts/route.ts",
  ),
  "utf8",
);
const chartUpdateRoute = fs.readFileSync(
  path.join(
    apiRoot,
    "src/app/api/v1/businesses/[businessId]/chart-of-accounts/[accountId]/route.ts",
  ),
  "utf8",
);
const reversalRoute = fs.readFileSync(
  path.join(
    apiRoot,
    "src/app/api/v1/businesses/[businessId]/journal-entries/[journalEntryId]/reversals/route.ts",
  ),
  "utf8",
);

test("ledger schema uses same-business references, exact ETB amounts, and idempotency", () => {
  assert.match(schema, /pgTable\(\s*"chart_of_accounts"/);
  assert.match(schema, /pgTable\(\s*"journal_entries"/);
  assert.match(schema, /pgTable\(\s*"journal_entry_lines"/);
  assert.match(schema, /pgTable\(\s*"journal_entry_reversals"/);
  assert.match(schema, /journal_entry_lines_founder_business_fk/);
  assert.match(schema, /journal_entry_lines_financial_account_business_fk/);
  assert.match(schema, /journal_entry_lines_expense_category_business_fk/);
  assert.match(schema, /numeric\("debit_amount", \{\s*precision: 18,\s*scale: 2/);
  assert.match(schema, /journal_entries_business_idempotency_idx/);
  assert.match(schema, /financial_accounts_id_business_idx/);
});

test("posting validates balanced lines, locks business and accounts, and audits atomically", () => {
  assert.match(ledger, /normalizeJournalLines\(input\.lines\)/);
  assert.match(ledger, /return db\.transaction\(async \(tx\)/);
  assert.match(ledger, /requireBusinessRole\(actor, businessId, \["partner"\], tx\)/);
  assert.match(ledger, /\.for\("update"\)/);
  assert.match(ledger, /requestHash: string/);
  assert.match(ledger, /another actor or with different journal data/);
  assert.match(ledger, /await insertLines\(tx, input\.businessId, entry\.id, lines\)/);
  assert.match(ledger, /status: "posted"/);
  assert.match(ledger, /accounting\.journal_entry_posted/);
  assert.match(ledger, /writeAuditLog\([\s\S]*?\n\s*tx,/);
});

test("reversal service writes a separate compensating entry and append-only record", () => {
  assert.match(ledger, /reverseJournalLines\(originalLines\)/);
  assert.match(ledger, /insert\(journalEntries\)[\s\S]*?sourceType: "journal_entry_reversal"/);
  assert.match(ledger, /insert\(journalEntryReversals\)/);
  assert.match(ledger, /accounting\.journal_entry_reversed/);
  assert.match(migration, /Posted journal entries are immutable/);
  assert.match(migration, /journal_entry_reversals_append_only/);
  assert.match(migration, /Compensating journal entry must exactly reverse the original lines/);
  assert.match(migration, /journal_entry_reversals_original_business_idx/);
});

test("database posting trigger rejects empty or unbalanced entries and RLS has read-only policies", () => {
  assert.match(
    migration,
    /line_count < 2 OR debit_total <= 0 OR debit_total <> credit_total/,
  );
  assert.match(migration, /journal_entries_insert_guard/);
  assert.match(migration, /journal_entry_lines_write_guard/);
  assert.match(migration, /ENABLE ROW LEVEL SECURITY/);
  assert.match(migration, /journal_entries_select_finance_viewer/);
  assert.doesNotMatch(migration, /CREATE POLICY[^;]+FOR (INSERT|UPDATE|DELETE)/);
});

test("journal and reversal routes verify actors server-side; arbitrary posting is not exposed", () => {
  assert.match(journalRoute, /requireAuthenticatedActor\(request\)/);
  assert.match(journalRoute, /listJournalEntries\(actor,/);
  assert.doesNotMatch(journalRoute, /export async function POST/);
  assert.doesNotMatch(journalRoute, /actorUserId|createdByUserId|postedByUserId/);
  assert.match(chartRoute, /createChartOfAccount\(actor,/);
  assert.match(chartUpdateRoute, /updateChartOfAccount\(actor,/);
  assert.match(chartUpdateRoute, /export async function PATCH/);
  assert.match(reversalRoute, /requireAuthenticatedActor\(request\)/);
  assert.match(reversalRoute, /Idempotency-Key is required/);
  assert.match(reversalRoute, /reverseJournalEntry\(actor,/);
  assert.doesNotMatch(reversalRoute, /reversedByUserId|actorUserId/);
});
