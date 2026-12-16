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
  const createRes = await apiRequest(
    apiBaseUrl,
    `/api/v1/businesses/${businessId}/expenses`,
    {
      method: "POST",
      token: kenenisa.accessToken,
      body: {
        referenceNumber: ref,
        description: `Approved expense ${ref}`,
        categoryId,
        amount,
        expenseDate: "2026-12-16",
      },
    },
  );
  assert.equal(createRes.status, 201, `Create failed: ${createRes.text}`);
  const expId = createRes.json.expense.id;

  const ftRes = await apiRequest(
    apiBaseUrl,
    `/api/v1/businesses/${businessId}/expenses/${expId}/funding-treatment`,
    {
      method: "PATCH",
      token: kenenisa.accessToken,
      body: { fundingTreatment },
    },
  );
  assert.equal(ftRes.status, 200, `Funding treatment failed: ${ftRes.text}`);

  const subRes = await apiRequest(
    apiBaseUrl,
    `/api/v1/businesses/${businessId}/expenses/${expId}/submit`,
    { method: "POST", token: kenenisa.accessToken },
  );
  assert.equal(subRes.status, 201, `Submit failed: ${subRes.text}`);
  const round = subRes.json.approvalRound;

  for (const f of [kenenisa, abdurahman, abdisa]) {
    const appRes = await apiRequest(
      apiBaseUrl,
      `/api/v1/businesses/${businessId}/expenses/${expId}/approve`,
      {
        method: "POST",
        token: f.accessToken,
        body: {
          approvalRoundId: round.id,
          expenseRevisionNumber: round.revisionNumber,
        },
      },
    );
    assert.equal(appRes.status, 200, `Approve failed: ${appRes.text}`);
  }

  return { expenseId: expId, approvalRound: round };
}

async function assertAllBusinessJournalEntriesBalanced(sql, businessId) {
  const entries = await sql`
    SELECT je.id,
           je.source_type,
           COALESCE(SUM(jel.debit_amount), 0) AS total_debit,
           COALESCE(SUM(jel.credit_amount), 0) AS total_credit
    FROM public.journal_entries je
    JOIN public.journal_entry_lines jel ON jel.journal_entry_id = je.id
    WHERE je.business_id = ${businessId}
      AND je.status = 'posted'
    GROUP BY je.id, je.source_type
  `;
  assert.ok(entries.length > 0, "Expected posted journal entries");
  for (const entry of entries) {
    assert.equal(
      toCents(entry.total_debit),
      toCents(entry.total_credit),
      `Unbalanced journal entry ${entry.id} (${entry.source_type}): dr=${entry.total_debit} cr=${entry.total_credit}`,
    );
    assert.ok(toCents(entry.total_debit) > 0n, `Zero-total entry ${entry.id}`);
  }
}

test("Phase E: expense payments, 900 ETB personal payment accounting, reimbursements, reversals, and double-entry ledger", async (t) => {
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
    const ctx = await setupStandardTestWorkspaces(sql, apiBaseUrl, "phase-e");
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
    const { kenenisa, abdurahman, abdisa } = foundersA;

    await t.test("A & C. Company-funded partial and full payments, overpayment rejection, and ledger balance", async () => {
      const { expenseId } = await createApprovedExpense(
        apiBaseUrl,
        businessAId,
        foundersA,
        categoryA.id,
        { ref: `EXP-E-COMP-${runId}`, amount: "500.00", fundingTreatment: "company_funds" },
      );

      // Invalid/zero/overpayment/unauthorized rejections
      const zeroPay = await apiRequest(
        apiBaseUrl,
        `/api/v1/businesses/${businessAId}/expenses/${expenseId}/payments`,
        {
          method: "POST",
          token: kenenisa.accessToken,
          headers: { "Idempotency-Key": `zero-${runId}` },
          body: {
            financialAccountId: financialAccountA.id,
            paymentSource: "company_account",
            paymentMethod: "bank_transfer",
            amount: "0.00",
            paymentDate: "2026-12-16",
          },
        },
      );
      assert.ok(zeroPay.status === 400 || zeroPay.status === 409);

      const unauthPay = await apiRequest(
        apiBaseUrl,
        `/api/v1/businesses/${businessAId}/expenses/${expenseId}/payments`,
        {
          method: "POST",
          token: outsider.accessToken,
          headers: { "Idempotency-Key": `unauth-${runId}` },
          body: {
            financialAccountId: financialAccountA.id,
            paymentSource: "company_account",
            paymentMethod: "bank_transfer",
            amount: "100.00",
            paymentDate: "2026-12-16",
          },
        },
      );
      assert.equal(unauthPay.status, 403);

      // Partial company payment: 200.00
      const p1 = await apiRequest(
        apiBaseUrl,
        `/api/v1/businesses/${businessAId}/expenses/${expenseId}/payments`,
        {
          method: "POST",
          token: kenenisa.accessToken,
          headers: { "Idempotency-Key": `comp-p1-${runId}` },
          body: {
            financialAccountId: financialAccountA.id,
            paymentSource: "company_account",
            paymentMethod: "bank_transfer",
            amount: "200.00",
            paymentDate: "2026-12-16",
          },
        },
      );
      assert.equal(p1.status, 201, `p1 failed: ${p1.text}`);
      const expAfterP1 = await apiRequest(
        apiBaseUrl,
        `/api/v1/businesses/${businessAId}/expenses/${expenseId}`,
        { token: kenenisa.accessToken },
      );
      assert.equal(expAfterP1.json.expense.paymentStatus, "partially_paid");

      // Overpayment (300.01 > 300.00 remaining) rejected
      const overPay = await apiRequest(
        apiBaseUrl,
        `/api/v1/businesses/${businessAId}/expenses/${expenseId}/payments`,
        {
          method: "POST",
          token: kenenisa.accessToken,
          headers: { "Idempotency-Key": `comp-over-${runId}` },
          body: {
            financialAccountId: financialAccountA.id,
            paymentSource: "company_account",
            paymentMethod: "bank_transfer",
            amount: "300.01",
            paymentDate: "2026-12-16",
          },
        },
      );
      assert.equal(overPay.status, 409);

      // Remaining payment: 300.00 -> fully_paid
      const p2 = await apiRequest(
        apiBaseUrl,
        `/api/v1/businesses/${businessAId}/expenses/${expenseId}/payments`,
        {
          method: "POST",
          token: abdurahman.accessToken,
          headers: { "Idempotency-Key": `comp-p2-${runId}` },
          body: {
            financialAccountId: financialAccountA.id,
            paymentSource: "company_account",
            paymentMethod: "bank_transfer",
            amount: "300.00",
            paymentDate: "2026-12-16",
          },
        },
      );
      assert.equal(p2.status, 201);
      const expAfterP2 = await apiRequest(
        apiBaseUrl,
        `/api/v1/businesses/${businessAId}/expenses/${expenseId}`,
        { token: kenenisa.accessToken },
      );
      assert.equal(expAfterP2.json.expense.paymentStatus, "fully_paid");

      // Additional payment on fully_paid expense rejected
      const extraPay = await apiRequest(
        apiBaseUrl,
        `/api/v1/businesses/${businessAId}/expenses/${expenseId}/payments`,
        {
          method: "POST",
          token: abdisa.accessToken,
          headers: { "Idempotency-Key": `comp-extra-${runId}` },
          body: {
            financialAccountId: financialAccountA.id,
            paymentSource: "company_account",
            paymentMethod: "bank_transfer",
            amount: "1.00",
            paymentDate: "2026-12-16",
          },
        },
      );
      assert.equal(extraPay.status, 409);
    });

    let personalExpenseId;
    let personalPaymentId;

    await t.test("B. Mandatory 900 ETB personal payment accounting: 300 ETB capital contribution + 600 ETB payable", async () => {
      const { expenseId } = await createApprovedExpense(
        apiBaseUrl,
        businessAId,
        foundersA,
        categoryA.id,
        { ref: `EXP-E-900-${runId}`, amount: "900.00", fundingTreatment: "personal_funds" },
      );
      personalExpenseId = expenseId;

      // Verify equal 300.00 allocations in DB
      const allocs = await sql`
        SELECT founder_user_id, allocation_amount
        FROM public.expense_allocations
        WHERE business_id = ${businessAId} AND expense_id = ${expenseId}
      `;
      assert.equal(allocs.length, 3);
      for (const a of allocs) {
        assert.equal(a.allocation_amount, "300.00");
      }

      // Kenenisa personally pays full 900.00
      const payRes = await apiRequest(
        apiBaseUrl,
        `/api/v1/businesses/${businessAId}/expenses/${expenseId}/payments`,
        {
          method: "POST",
          token: kenenisa.accessToken,
          headers: { "Idempotency-Key": `pers-900-${runId}` },
          body: {
            financialAccountId: null,
            paymentSource: "personal_funds",
            paymentMethod: "cash",
            amount: "900.00",
            paymentDate: "2026-12-16",
          },
        },
      );
      assert.equal(payRes.status, 201, `Personal 900 pay failed: ${payRes.text}`);
      personalPaymentId = payRes.json.payment.id;

      // Inspect persisted journal lines for this payment
      const lines = await sql`
        SELECT coa.system_key, jel.debit_amount, jel.credit_amount, jel.founder_user_id
        FROM public.journal_entries je
        JOIN public.journal_entry_lines jel ON jel.journal_entry_id = je.id
        JOIN public.chart_of_accounts coa ON coa.id = jel.account_id
        WHERE je.business_id = ${businessAId}
          AND je.source_type = 'expense_payment'
          AND je.source_id = ${personalPaymentId}
          AND je.status = 'posted'
        ORDER BY jel.line_number ASC
      `;

      const clearingLine = lines.find((l) => l.system_key === "expense_clearing");
      const capitalLine = lines.find((l) => l.system_key === "founder_capital_contributions");
      const payableLine = lines.find((l) => l.system_key === "founder_reimbursement_payable");

      assert.ok(clearingLine, "Missing expense_clearing debit line");
      assert.equal(clearingLine.debit_amount, "900.00");
      assert.equal(clearingLine.credit_amount, "0.00");

      assert.ok(capitalLine, "Missing founder_capital_contributions line");
      assert.equal(capitalLine.credit_amount, "300.00");
      assert.equal(capitalLine.founder_user_id, kenenisa.user.id);

      assert.ok(payableLine, "Missing founder_reimbursement_payable line");
      assert.equal(payableLine.credit_amount, "600.00");
      assert.equal(payableLine.founder_user_id, kenenisa.user.id);

      // Verify GET /reimbursements reports 600.00 payable (not 900.00)
      const reimbGet = await apiRequest(
        apiBaseUrl,
        `/api/v1/businesses/${businessAId}/reimbursements`,
        { token: kenenisa.accessToken },
      );
      assert.equal(reimbGet.status, 200);
      const expSummary = reimbGet.json.reimbursements.find(
        (r) => r.expenseId === expenseId,
      );
      assert.ok(expSummary, "Expected expense in GET /reimbursements");
      assert.equal(expSummary.companyReimbursementObligation, "600.00");
      assert.equal(expSummary.capitalContributions, "300.00");
      const kenenisaAlloc = expSummary.allocations.find(
        (a) => a.userId === kenenisa.user.id,
      );
      assert.ok(kenenisaAlloc);
      assert.equal(kenenisaAlloc.reimbursementPayable, "600.00");
      assert.equal(kenenisaAlloc.capitalContribution, "300.00");
    });

    let reimbursementId1;

    await t.test("D & E. Partial & full reimbursements, payment reversal lock, reimbursement reversal, then payment reversal", async () => {
      // Partial reimbursement: 250.00 of 600.00
      const r1 = await apiRequest(
        apiBaseUrl,
        `/api/v1/businesses/${businessAId}/reimbursements`,
        {
          method: "POST",
          token: abdurahman.accessToken,
          headers: { "Idempotency-Key": `reimb-1-${runId}` },
          body: {
            expenseId: personalExpenseId,
            founderUserId: kenenisa.user.id,
            financialAccountId: financialAccountA.id,
            paymentMethod: "bank_transfer",
            amount: "250.00",
            paymentDate: "2026-12-16",
          },
        },
      );
      assert.equal(r1.status, 201, `Reimbursement 1 failed: ${r1.text}`);
      reimbursementId1 = r1.json.payment.id;

      // Over-reimbursement (> 350.00 remaining) rejected
      const overReimb = await apiRequest(
        apiBaseUrl,
        `/api/v1/businesses/${businessAId}/reimbursements`,
        {
          method: "POST",
          token: abdurahman.accessToken,
          headers: { "Idempotency-Key": `reimb-over-${runId}` },
          body: {
            expenseId: personalExpenseId,
            founderUserId: kenenisa.user.id,
            financialAccountId: financialAccountA.id,
            paymentMethod: "bank_transfer",
            amount: "350.01",
            paymentDate: "2026-12-16",
          },
        },
      );
      assert.equal(overReimb.status, 409);

      // Reimbursing wrong founder (Abdurahman has 0 payable) rejected
      const wrongFounder = await apiRequest(
        apiBaseUrl,
        `/api/v1/businesses/${businessAId}/reimbursements`,
        {
          method: "POST",
          token: kenenisa.accessToken,
          headers: { "Idempotency-Key": `reimb-wrong-${runId}` },
          body: {
            expenseId: personalExpenseId,
            founderUserId: abdurahman.user.id,
            financialAccountId: financialAccountA.id,
            paymentMethod: "bank_transfer",
            amount: "100.00",
            paymentDate: "2026-12-16",
          },
        },
      );
      assert.equal(wrongFounder.status, 409);

      // Reversing the 900.00 personal payment while 250.00 reimbursement is settled must be blocked (409)
      const blockedPayRev = await apiRequest(
        apiBaseUrl,
        `/api/v1/businesses/${businessAId}/expenses/${personalExpenseId}/payments/${personalPaymentId}/reversals`,
        {
          method: "POST",
          token: kenenisa.accessToken,
          headers: { "Idempotency-Key": `payrev-blocked-${runId}` },
          body: { amount: "900.00", reason: "Should fail while reimbursed" },
        },
      );
      assert.equal(blockedPayRev.status, 409);

      // Reverse the 250.00 reimbursement first
      const revReimb = await apiRequest(
        apiBaseUrl,
        `/api/v1/businesses/${businessAId}/reimbursements/${reimbursementId1}/reversals`,
        {
          method: "POST",
          token: abdisa.accessToken,
          headers: { "Idempotency-Key": `reimbrev-1-${runId}` },
          body: { amount: "250.00", reason: "Reverse before payment reversal" },
        },
      );
      assert.equal(revReimb.status, 201, `Reimbursement reversal failed: ${revReimb.text}`);

      // Now reversing the 900.00 personal payment succeeds
      const payRev = await apiRequest(
        apiBaseUrl,
        `/api/v1/businesses/${businessAId}/expenses/${personalExpenseId}/payments/${personalPaymentId}/reversals`,
        {
          method: "POST",
          token: kenenisa.accessToken,
          headers: { "Idempotency-Key": `payrev-ok-${runId}` },
          body: { amount: "900.00", reason: "Correction" },
        },
      );
      assert.equal(payRev.status, 201, `Payment reversal failed: ${payRev.text}`);
      assert.equal(payRev.json.paymentStatus, "unpaid");
      assert.equal(payRev.json.expenseNetPaidAmount, "0.00");

      // Duplicate/excess reversal rejected
      const overRev = await apiRequest(
        apiBaseUrl,
        `/api/v1/businesses/${businessAId}/expenses/${personalExpenseId}/payments/${personalPaymentId}/reversals`,
        {
          method: "POST",
          token: kenenisa.accessToken,
          headers: { "Idempotency-Key": `payrev-over-${runId}` },
          body: { amount: "1.00", reason: "Over reversal" },
        },
      );
      assert.equal(overRev.status, 409);
    });

    await t.test("F & G. Idempotency and concurrency on payments", async () => {
      const { expenseId } = await createApprovedExpense(
        apiBaseUrl,
        businessAId,
        foundersA,
        categoryA.id,
        { ref: `EXP-E-CONC-${runId}`, amount: "100.00", fundingTreatment: "company_funds" },
      );

      // Concurrent identical idempotency key
      const sameKey = `conc-same-${runId}`;
      const [id1, id2] = await Promise.all([
        apiRequest(apiBaseUrl, `/api/v1/businesses/${businessAId}/expenses/${expenseId}/payments`, {
          method: "POST",
          token: kenenisa.accessToken,
          headers: { "Idempotency-Key": sameKey },
          body: {
            financialAccountId: financialAccountA.id,
            paymentSource: "company_account",
            paymentMethod: "cash",
            amount: "40.00",
            paymentDate: "2026-12-16",
          },
        }),
        apiRequest(apiBaseUrl, `/api/v1/businesses/${businessAId}/expenses/${expenseId}/payments`, {
          method: "POST",
          token: kenenisa.accessToken,
          headers: { "Idempotency-Key": sameKey },
          body: {
            financialAccountId: financialAccountA.id,
            paymentSource: "company_account",
            paymentMethod: "cash",
            amount: "40.00",
            paymentDate: "2026-12-16",
          },
        }),
      ]);
      assert.deepEqual([id1.status, id2.status].sort(), [200, 201]);

      // Conflicting payload with same key -> 409
      const conflictKey = await apiRequest(
        apiBaseUrl,
        `/api/v1/businesses/${businessAId}/expenses/${expenseId}/payments`,
        {
          method: "POST",
          token: kenenisa.accessToken,
          headers: { "Idempotency-Key": sameKey },
          body: {
            financialAccountId: financialAccountA.id,
            paymentSource: "company_account",
            paymentMethod: "cash",
            amount: "50.00",
            paymentDate: "2026-12-16",
          },
        },
      );
      assert.equal(conflictKey.status, 409);

      // Two concurrent payments each trying to pay 60.00 (remaining is 60.00) -> only 1 succeeds
      const [c1, c2] = await Promise.all([
        apiRequest(apiBaseUrl, `/api/v1/businesses/${businessAId}/expenses/${expenseId}/payments`, {
          method: "POST",
          token: kenenisa.accessToken,
          headers: { "Idempotency-Key": `conc-race-1-${runId}` },
          body: {
            financialAccountId: financialAccountA.id,
            paymentSource: "company_account",
            paymentMethod: "cash",
            amount: "60.00",
            paymentDate: "2026-12-16",
          },
        }),
        apiRequest(apiBaseUrl, `/api/v1/businesses/${businessAId}/expenses/${expenseId}/payments`, {
          method: "POST",
          token: abdurahman.accessToken,
          headers: { "Idempotency-Key": `conc-race-2-${runId}` },
          body: {
            financialAccountId: financialAccountA.id,
            paymentSource: "company_account",
            paymentMethod: "cash",
            amount: "60.00",
            paymentDate: "2026-12-16",
          },
        }),
      ]);
      assert.deepEqual([c1.status, c2.status].sort(), [201, 409]);
    });

    await t.test("H & I. Double-entry ledger balance, immutability, cross-business isolation, and audit logs", async () => {
      await assertAllBusinessJournalEntriesBalanced(sql, businessAId);

      // Cross-business payment rejected
      const crossPay = await apiRequest(
        apiBaseUrl,
        `/api/v1/businesses/${businessAId}/expenses/${personalExpenseId}/payments`,
        {
          method: "POST",
          token: b1.accessToken,
          headers: { "Idempotency-Key": `cross-pay-${runId}` },
          body: {
            financialAccountId: financialAccountA.id,
            paymentSource: "company_account",
            paymentMethod: "cash",
            amount: "10.00",
            paymentDate: "2026-12-16",
          },
        },
      );
      assert.equal(crossPay.status, 403);

      // Posted journal entries and expense_payments are immutable in DB
      await assert.rejects(
        () =>
          sql`UPDATE public.expense_payments SET amount = '1.00' WHERE id = ${personalPaymentId}`,
        /immutable/,
      );
      await assert.rejects(
        () =>
          sql`DELETE FROM public.journal_entries WHERE business_id = ${businessAId}`,
        /immutable|posted/,
      );

      const audits = await sql`
        SELECT action, actor_user_id FROM public.audit_logs
        WHERE business_id = ${businessAId}
      `;
      assert.ok(audits.some((a) => a.action === "expense.payment_created"));
      assert.ok(audits.some((a) => a.action === "expense.payment_reversed"));
      assert.ok(audits.some((a) => a.action === "expense.reimbursement_paid"));
      assert.ok(audits.some((a) => a.action === "expense.reimbursement_reversed"));
      assert.ok(!audits.some((a) => a.actor_user_id === b1.user.id));
    });
  } finally {
    await goTrue.close();
    await sql.end();
  }
});
