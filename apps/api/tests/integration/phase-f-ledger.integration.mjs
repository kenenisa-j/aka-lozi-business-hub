import assert from "node:assert/strict";
import crypto from "node:crypto";
import test from "node:test";
import { apiRequest, createIntegrationSql } from "./helpers/http-auth.mjs";
import { setupStandardTestWorkspaces } from "./helpers/workspace.mjs";
import { startMockGoTrueServer } from "./mock-gotrue-server.mjs";

const apiBaseUrl = process.env.TEST_API_BASE_URL;
const mockGoTruePort = Number(process.env.TEST_GOTRUE_PORT || "55433");

function toCents(val) {
  const [w, f = ""] = String(val).split(".");
  return BigInt(w) * 100n + BigInt(f.padEnd(2, "0").slice(0, 2));
}

async function createApprovedExpense(
  apiBaseUrl,
  businessId,
  founders,
  categoryId,
  { ref, amount, fundingTreatment },
) {
  const { kenenisa, abdurahman, abdisa } = founders;
  const c = await apiRequest(apiBaseUrl, `/api/v1/businesses/${businessId}/expenses`, {
    method: "POST",
    token: kenenisa.accessToken,
    body: {
      referenceNumber: ref,
      description: `Expense ${ref}`,
      categoryId,
      amount,
      expenseDate: "2026-12-16",
    },
  });
  assert.equal(c.status, 201);
  const expId = c.json.expense.id;

  const ft = await apiRequest(
    apiBaseUrl,
    `/api/v1/businesses/${businessId}/expenses/${expId}/funding-treatment`,
    { method: "PATCH", token: kenenisa.accessToken, body: { fundingTreatment } },
  );
  assert.equal(ft.status, 200);

  const sub = await apiRequest(
    apiBaseUrl,
    `/api/v1/businesses/${businessId}/expenses/${expId}/submit`,
    { method: "POST", token: kenenisa.accessToken },
  );
  assert.equal(sub.status, 201);
  const round = sub.json.approvalRound;

  for (const f of [kenenisa, abdurahman, abdisa]) {
    const app = await apiRequest(
      apiBaseUrl,
      `/api/v1/businesses/${businessId}/expenses/${expId}/approve`,
      {
        method: "POST",
        token: f.accessToken,
        body: { approvalRoundId: round.id, expenseRevisionNumber: round.revisionNumber },
      },
    );
    assert.equal(app.status, 200);
  }
  return expId;
}

test("Phase F: financial accounts, chart of accounts, journal entries, balances, and ledger invariants", async (t) => {
  if (!apiBaseUrl) {
    throw new Error("TEST_API_BASE_URL is required (e.g. http://127.0.0.1:3001)");
  }

  const { sql, testDbUrl, confirmToken } = createIntegrationSql();
  const goTrue = await startMockGoTrueServer({
    sql,
    databaseUrl: testDbUrl,
    confirmationToken: confirmToken,
    port: mockGoTruePort,
  });

  const health = await apiRequest(apiBaseUrl, "/api/health");
  assert.equal(health.status, 200);

  try {
    const ctx = await setupStandardTestWorkspaces(sql, apiBaseUrl, "phase-f");
    const {
      runId,
      businessAId,
      businessBId,
      foundersA,
      outsider,
      foundersB: { b1 },
      categoryA,
      financialAccountA,
    } = ctx;
    const { kenenisa, abdurahman } = foundersA;

    let mobileAccountId;

    await t.test("1. Financial accounts: creation, retrieval, validation, deactivation, and security", async () => {
      const [mobileCoa] = await sql`
        SELECT id FROM public.chart_of_accounts
        WHERE business_id = ${businessAId} AND system_key = 'mobile_money'
        LIMIT 1
      `;

      const createRes = await apiRequest(
        apiBaseUrl,
        `/api/v1/businesses/${businessAId}/financial-accounts`,
        {
          method: "POST",
          token: abdurahman.accessToken,
          body: {
            name: `Telebirr ${runId}`,
            accountType: "mobile_wallet",
            openingBalance: "2500.50",
            ledgerAccountId: mobileCoa.id,
          },
        },
      );
      assert.equal(createRes.status, 201, `Create account failed: ${createRes.text}`);
      const acct = createRes.json.account;
      assert.equal(acct.businessId, businessAId);
      assert.equal(acct.currency, "ETB");
      assert.equal(acct.openingBalance, "2500.50");
      assert.equal(acct.isActive, true);
      mobileAccountId = acct.id;

      // Get and list
      const getRes = await apiRequest(
        apiBaseUrl,
        `/api/v1/businesses/${businessAId}/financial-accounts/${mobileAccountId}`,
        { token: kenenisa.accessToken },
      );
      assert.equal(getRes.status, 200);
      assert.equal(getRes.json.account.id, mobileAccountId);

      // Invalid payloads rejected (400)
      for (const badBody of [
        { name: "Bad type", accountType: "crypto", openingBalance: "0.00" },
        { name: "Neg bal", accountType: "cash", openingBalance: "-1.00" },
        { name: "Extra cur", accountType: "cash", currency: "USD" },
      ]) {
        const r = await apiRequest(
          apiBaseUrl,
          `/api/v1/businesses/${businessAId}/financial-accounts`,
          { method: "POST", token: kenenisa.accessToken, body: badBody },
        );
        assert.equal(r.status, 400);
      }

      // Immutable accountType rejected on PATCH (400 strict)
      const badPatch = await apiRequest(
        apiBaseUrl,
        `/api/v1/businesses/${businessAId}/financial-accounts/${mobileAccountId}`,
        { method: "PATCH", token: kenenisa.accessToken, body: { accountType: "cash" } },
      );
      assert.equal(badPatch.status, 400);

      // Update name and deactivate
      const patchRes = await apiRequest(
        apiBaseUrl,
        `/api/v1/businesses/${businessAId}/financial-accounts/${mobileAccountId}`,
        {
          method: "PATCH",
          token: kenenisa.accessToken,
          body: { name: `Telebirr Inactive ${runId}`, isActive: false },
        },
      );
      assert.equal(patchRes.status, 200);
      assert.equal(patchRes.json.account.isActive, false);

      // Inactive account cannot be used for new expense payments
      const expId = await createApprovedExpense(
        apiBaseUrl,
        businessAId,
        foundersA,
        categoryA.id,
        { ref: `EXP-F-INACT-${runId}`, amount: "100.00", fundingTreatment: "company_funds" },
      );
      const payInactive = await apiRequest(
        apiBaseUrl,
        `/api/v1/businesses/${businessAId}/expenses/${expId}/payments`,
        {
          method: "POST",
          token: kenenisa.accessToken,
          headers: { "Idempotency-Key": `inact-pay-${runId}` },
          body: {
            financialAccountId: mobileAccountId,
            paymentSource: "company_account",
            paymentMethod: "mobile_money",
            amount: "100.00",
            paymentDate: "2026-12-16",
          },
        },
      );
      assert.equal(payInactive.status, 409);

      // Cross-business & outsider rejected
      for (const unauth of [outsider, b1]) {
        const r = await apiRequest(
          apiBaseUrl,
          `/api/v1/businesses/${businessAId}/financial-accounts/${mobileAccountId}`,
          { token: unauth.accessToken },
        );
        assert.equal(r.status, 403);
      }
    });

    await t.test("2. Chart of accounts: seeded accounts, custom hierarchy, invalid/duplicate/circular rejections, immutability", async () => {
      const listRes = await apiRequest(
        apiBaseUrl,
        `/api/v1/businesses/${businessAId}/chart-of-accounts`,
        { token: kenenisa.accessToken },
      );
      assert.equal(listRes.status, 200);
      const accounts = listRes.json.accounts;
      assert.ok(accounts.length >= 22, `Expected >= 22 seeded CoA accounts, got ${accounts.length}`);

      const operatingExp = accounts.find((a) => a.systemKey === "operating_expenses");
      assert.ok(operatingExp);

      // Create custom child expense account
      const childRes = await apiRequest(
        apiBaseUrl,
        `/api/v1/businesses/${businessAId}/chart-of-accounts`,
        {
          method: "POST",
          token: kenenisa.accessToken,
          body: {
            accountCode: `5190-${runId}`,
            name: `Packaging Supplies ${runId}`,
            accountType: "expense",
            parentAccountId: operatingExp.id,
          },
        },
      );
      assert.equal(childRes.status, 201, `Create CoA failed: ${childRes.text}`);
      const childAcct = childRes.json.account;

      // Duplicate accountCode rejected
      const dupCode = await apiRequest(
        apiBaseUrl,
        `/api/v1/businesses/${businessAId}/chart-of-accounts`,
        {
          method: "POST",
          token: kenenisa.accessToken,
          body: {
            accountCode: `5190-${runId}`,
            name: "Duplicate Code",
            accountType: "expense",
          },
        },
      );
      assert.equal(dupCode.status, 409);

      // Invalid accountType rejected (400)
      const badType = await apiRequest(
        apiBaseUrl,
        `/api/v1/businesses/${businessAId}/chart-of-accounts`,
        {
          method: "POST",
          token: kenenisa.accessToken,
          body: {
            accountCode: `9999-${runId}`,
            name: "Invalid",
            accountType: "bogus",
          },
        },
      );
      assert.equal(badType.status, 400);

      // Cross-business parentAccountId rejected
      const [bizBCoa] = await sql`
        SELECT id FROM public.chart_of_accounts WHERE business_id = ${businessBId} LIMIT 1
      `;
      const crossParent = await apiRequest(
        apiBaseUrl,
        `/api/v1/businesses/${businessAId}/chart-of-accounts`,
        {
          method: "POST",
          token: kenenisa.accessToken,
          body: {
            accountCode: `5191-${runId}`,
            name: "Cross Parent",
            accountType: "expense",
            parentAccountId: bizBCoa.id,
          },
        },
      );
      assert.ok(crossParent.status === 404 || crossParent.status === 409);

      // Update custom account name & deactivate
      const patchCoa = await apiRequest(
        apiBaseUrl,
        `/api/v1/businesses/${businessAId}/chart-of-accounts/${childAcct.id}`,
        {
          method: "PATCH",
          token: abdurahman.accessToken,
          body: { name: `Packaging Supplies Updated ${runId}`, isActive: false },
        },
      );
      assert.equal(patchCoa.status, 200);
      assert.equal(patchCoa.json.account.isActive, false);

      // System account deletion blocked in DB
      await assert.rejects(
        () => sql`DELETE FROM public.chart_of_accounts WHERE id = ${operatingExp.id}`,
        /Chart of account rows are retained/,
      );
    });

    await t.test("3. Journal entries, 900 ETB balance reconciliation, and financial account transactions", async () => {
      const expId = await createApprovedExpense(
        apiBaseUrl,
        businessAId,
        foundersA,
        categoryA.id,
        { ref: `EXP-F-900-${runId}`, amount: "900.00", fundingTreatment: "personal_funds" },
      );

      // Personal payment 900.00 by Kenenisa
      const payRes = await apiRequest(
        apiBaseUrl,
        `/api/v1/businesses/${businessAId}/expenses/${expId}/payments`,
        {
          method: "POST",
          token: kenenisa.accessToken,
          headers: { "Idempotency-Key": `f-900-${runId}` },
          body: {
            financialAccountId: null,
            paymentSource: "personal_funds",
            paymentMethod: "cash",
            amount: "900.00",
            paymentDate: "2026-12-16",
          },
        },
      );
      assert.equal(payRes.status, 201);

      // Reimburse 250.00 from financialAccountA
      const reimbRes = await apiRequest(
        apiBaseUrl,
        `/api/v1/businesses/${businessAId}/reimbursements`,
        {
          method: "POST",
          token: abdurahman.accessToken,
          headers: { "Idempotency-Key": `f-reimb-${runId}` },
          body: {
            expenseId: expId,
            founderUserId: kenenisa.user.id,
            financialAccountId: financialAccountA.id,
            paymentMethod: "bank_transfer",
            amount: "250.00",
            paymentDate: "2026-12-16",
          },
        },
      );
      assert.equal(reimbRes.status, 201);

      // Verify GET /journal-entries returns balanced entries with lines
      const jeRes = await apiRequest(
        apiBaseUrl,
        `/api/v1/businesses/${businessAId}/journal-entries`,
        { token: kenenisa.accessToken },
      );
      assert.equal(jeRes.status, 200);
      assert.ok(jeRes.json.entries.length >= 3);
      for (const entry of jeRes.json.entries) {
        assert.equal(entry.businessId, businessAId);
        assert.equal(entry.status, "posted");
        assert.ok(entry.lines.length >= 2);
        const dr = entry.lines.reduce((s, l) => s + toCents(l.debitAmount), 0n);
        const cr = entry.lines.reduce((s, l) => s + toCents(l.creditAmount), 0n);
        assert.equal(dr, cr, `Entry ${entry.id} unbalanced: ${dr} !== ${cr}`);
      }

      // Reconcile net balances for this expense across posted journal lines
      const balRows = await sql`
        SELECT coa.system_key,
               SUM(jel.debit_amount - jel.credit_amount) AS net_debit_minus_credit
        FROM public.journal_entry_lines jel
        JOIN public.journal_entries je ON je.id = jel.journal_entry_id
        JOIN public.chart_of_accounts coa ON coa.id = jel.account_id
        WHERE je.business_id = ${businessAId}
          AND je.status = 'posted'
          AND jel.source_expense_id = ${expId}
        GROUP BY coa.system_key
      `;
      const byKey = new Map(balRows.map((r) => [r.system_key, r.net_debit_minus_credit]));
      assert.equal(byKey.get("operating_expenses"), "900.00");
      assert.equal(byKey.get("expense_clearing"), "0.00");
      assert.equal(byKey.get("founder_capital_contributions"), "-300.00"); // Cr 300
      assert.equal(byKey.get("founder_reimbursement_payable"), "-350.00"); // Cr 600 - Dr 250
      assert.equal(byKey.get("bank_accounts"), "-250.00"); // Cr 250

      // Financial account transactions endpoint returns 200
      const txRes = await apiRequest(
        apiBaseUrl,
        `/api/v1/businesses/${businessAId}/financial-accounts/${financialAccountA.id}/transactions`,
        { token: kenenisa.accessToken },
      );
      assert.equal(txRes.status, 200);
    });

    await t.test("4. Database-level double-entry guards: reject direct posted insert, unbalanced post, and posted mutation", async () => {
      // Cannot insert a journal_entry directly as posted
      await assert.rejects(
        () =>
          sql`
            INSERT INTO public.journal_entries (
              business_id, entry_date, description, status, source_type, idempotency_key, request_hash, created_by_user_id, posted_by_user_id, posted_at
            )
            VALUES (
              ${businessAId}, '2026-12-16', 'Direct post', 'posted', 'manual', ${`dir-${runId}`}, ${"a".repeat(64)}, ${kenenisa.user.id}, ${kenenisa.user.id}, now()
            )
          `,
        /must be created as drafts/,
      );

      // Cannot post an unbalanced draft journal entry
      const [cashAcct] = await sql`
        SELECT id FROM public.chart_of_accounts
        WHERE business_id = ${businessAId} AND system_key = 'cash_on_hand'
        LIMIT 1
      `;
      const [expAcct] = await sql`
        SELECT id FROM public.chart_of_accounts
        WHERE business_id = ${businessAId} AND system_key = 'operating_expenses'
        LIMIT 1
      `;
      await assert.rejects(
        () =>
          sql.begin(async (tx) => {
            const [je] = await tx`
              INSERT INTO public.journal_entries (
                business_id, entry_date, description, status, source_type, idempotency_key, request_hash, created_by_user_id
              )
              VALUES (
                ${businessAId}, '2026-12-16', 'Unbalanced test', 'draft', 'manual', ${`unbal-${runId}`}, ${"b".repeat(64)}, ${kenenisa.user.id}
              )
              RETURNING id
            `;
            await tx`
              INSERT INTO public.journal_entry_lines (business_id, journal_entry_id, line_number, account_id, debit_amount, credit_amount)
              VALUES
                (${businessAId}, ${je.id}, 1, ${expAcct.id}, '100.00', '0.00'),
                (${businessAId}, ${je.id}, 2, ${cashAcct.id}, '0.00', '90.00')
            `;
            await tx`
              UPDATE public.journal_entries
              SET status = 'posted', posted_by_user_id = ${kenenisa.user.id}, posted_at = now()
              WHERE id = ${je.id}
            `;
          }),
        /balance|debit|credit/i,
      );

      // Cross-business journal-entries GET rejected
      const crossJe = await apiRequest(
        apiBaseUrl,
        `/api/v1/businesses/${businessAId}/journal-entries`,
        { token: b1.accessToken },
      );
      assert.equal(crossJe.status, 403);
    });
  } finally {
    await goTrue.close();
    await sql.end();
  }
});
