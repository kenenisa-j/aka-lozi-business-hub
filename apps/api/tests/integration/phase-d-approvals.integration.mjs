import assert from "node:assert/strict";
import crypto from "node:crypto";
import test from "node:test";
import { apiRequest, createIntegrationSql } from "./helpers/http-auth.mjs";
import { setupStandardTestWorkspaces } from "./helpers/workspace.mjs";
import { startMockGoTrueServer } from "./mock-gotrue-server.mjs";

const apiBaseUrl = process.env.TEST_API_BASE_URL;
const mockGoTruePort = Number(process.env.TEST_GOTRUE_PORT || "55433");

async function createDraftExpense(apiBaseUrl, businessId, token, { ref, amount, categoryId }) {
  const res = await apiRequest(
    apiBaseUrl,
    `/api/v1/businesses/${businessId}/expenses`,
    {
      method: "POST",
      token,
      body: {
        referenceNumber: ref,
        description: `Expense ${ref}`,
        categoryId,
        amount,
        expenseDate: "2026-12-16",
      },
    },
  );
  assert.equal(res.status, 201, `Failed to create expense: ${res.status} ${res.text}`);
  return res.json.expense;
}

async function setFundingAndSubmit(
  apiBaseUrl,
  businessId,
  expenseId,
  token,
  fundingTreatment = "company_funds",
  idempotencyKey = null,
) {
  const ft = await apiRequest(
    apiBaseUrl,
    `/api/v1/businesses/${businessId}/expenses/${expenseId}/funding-treatment`,
    {
      method: "PATCH",
      token,
      body: { fundingTreatment },
    },
  );
  assert.equal(ft.status, 200, `Failed funding treatment: ${ft.status} ${ft.text}`);

  const sub = await apiRequest(
    apiBaseUrl,
    `/api/v1/businesses/${businessId}/expenses/${expenseId}/submit`,
    {
      method: "POST",
      token,
      headers: idempotencyKey ? { "Idempotency-Key": idempotencyKey } : {},
    },
  );
  assert.equal(sub.status, 201, `Failed submit: ${sub.status} ${sub.text}`);
  return sub.json;
}

test("Phase D: three-founder unanimous expense approval workflow", async (t) => {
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
    const ctx = await setupStandardTestWorkspaces(sql, apiBaseUrl, "phase-d");
    const {
      runId,
      businessAId,
      businessBId,
      foundersA: { kenenisa, abdurahman, abdisa },
      outsider,
      foundersB: { b1 },
      categoryA,
    } = ctx;

    await t.test("A. Submission rules, draft approval rejection, idempotency, and unauthenticated rejection", async () => {
      const exp = await createDraftExpense(apiBaseUrl, businessAId, kenenisa.accessToken, {
        ref: `EXP-D-SUB-${runId}`,
        amount: "300.00",
        categoryId: categoryA.id,
      });

      // Unauthenticated submit rejected
      const unauth = await apiRequest(
        apiBaseUrl,
        `/api/v1/businesses/${businessAId}/expenses/${exp.id}/submit`,
        { method: "POST" },
      );
      assert.equal(unauth.status, 401);

      // Malformed expenseId rejected
      const badUuid = await apiRequest(
        apiBaseUrl,
        `/api/v1/businesses/${businessAId}/expenses/not-a-uuid/submit`,
        { method: "POST", token: kenenisa.accessToken },
      );
      assert.equal(badUuid.status, 400);

      // Submit without funding treatment rejected
      const noFt = await apiRequest(
        apiBaseUrl,
        `/api/v1/businesses/${businessAId}/expenses/${exp.id}/submit`,
        { method: "POST", token: kenenisa.accessToken },
      );
      assert.equal(noFt.status, 409);

      // Draft expense cannot be approved before submission
      const draftApprove = await apiRequest(
        apiBaseUrl,
        `/api/v1/businesses/${businessAId}/expenses/${exp.id}/approve`,
        {
          method: "POST",
          token: kenenisa.accessToken,
          body: { approvalRoundId: crypto.randomUUID(), expenseRevisionNumber: 1 },
        },
      );
      assert.equal(draftApprove.status, 409);

      // Valid submission with Idempotency-Key
      const idemKey = `sub-d-${runId}`;
      const submitted = await setFundingAndSubmit(
        apiBaseUrl,
        businessAId,
        exp.id,
        kenenisa.accessToken,
        "company_funds",
        idemKey,
      );
      const round = submitted.approvalRound;
      assert.equal(round.businessId, businessAId);
      assert.equal(round.expenseId, exp.id);
      assert.equal(round.revisionNumber, 2);
      assert.equal(round.status, "pending");

      // Replay with same Idempotency-Key returns 200 idempotent
      const replay = await apiRequest(
        apiBaseUrl,
        `/api/v1/businesses/${businessAId}/expenses/${exp.id}/submit`,
        {
          method: "POST",
          token: kenenisa.accessToken,
          headers: { "Idempotency-Key": idemKey },
        },
      );
      assert.equal(replay.status, 200);
      assert.equal(replay.json.idempotent, true);
      assert.equal(replay.json.approvalRound.id, round.id);
    });

    await t.test("B & C. All three founders must approve individually; creator cannot bypass or approve on behalf of others", async () => {
      const exp = await createDraftExpense(apiBaseUrl, businessAId, kenenisa.accessToken, {
        ref: `EXP-D-3F-${runId}`,
        amount: "900.00",
        categoryId: categoryA.id,
      });
      const { approvalRound } = await setFundingAndSubmit(
        apiBaseUrl,
        businessAId,
        exp.id,
        kenenisa.accessToken,
      );

      // Creator cannot pass another founder's identity in body (strict schema -> 400)
      const proxyAttempt = await apiRequest(
        apiBaseUrl,
        `/api/v1/businesses/${businessAId}/expenses/${exp.id}/approve`,
        {
          method: "POST",
          token: kenenisa.accessToken,
          body: {
            approvalRoundId: approvalRound.id,
            expenseRevisionNumber: approvalRound.revisionNumber,
            founderUserId: abdurahman.user.id,
          },
        },
      );
      assert.equal(proxyAttempt.status, 400);

      // 1st approval: Kenenisa (creator) -> still pending_approval
      const a1 = await apiRequest(
        apiBaseUrl,
        `/api/v1/businesses/${businessAId}/expenses/${exp.id}/approve`,
        {
          method: "POST",
          token: kenenisa.accessToken,
          body: { approvalRoundId: approvalRound.id, expenseRevisionNumber: approvalRound.revisionNumber },
        },
      );
      assert.equal(a1.status, 200);
      assert.equal(a1.json.expenseStatus, "pending_approval");
      assert.equal(a1.json.approvalRound.status, "pending");

      // Creator repeating identical approval is idempotent and does NOT count as 2/3
      const a1Dup = await apiRequest(
        apiBaseUrl,
        `/api/v1/businesses/${businessAId}/expenses/${exp.id}/approve`,
        {
          method: "POST",
          token: kenenisa.accessToken,
          body: { approvalRoundId: approvalRound.id, expenseRevisionNumber: approvalRound.revisionNumber },
        },
      );
      assert.equal(a1Dup.status, 200);
      assert.equal(a1Dup.json.idempotent, true);
      assert.equal(a1Dup.json.expenseStatus, "pending_approval");

      // 2nd approval: Abdurahman -> still pending_approval
      const a2 = await apiRequest(
        apiBaseUrl,
        `/api/v1/businesses/${businessAId}/expenses/${exp.id}/approve`,
        {
          method: "POST",
          token: abdurahman.accessToken,
          body: { approvalRoundId: approvalRound.id, expenseRevisionNumber: approvalRound.revisionNumber },
        },
      );
      assert.equal(a2.status, 200);
      assert.equal(a2.json.expenseStatus, "pending_approval");
      assert.equal(a2.json.approvalRound.status, "pending");

      // 3rd approval: Abdisa -> approved!
      const a3 = await apiRequest(
        apiBaseUrl,
        `/api/v1/businesses/${businessAId}/expenses/${exp.id}/approve`,
        {
          method: "POST",
          token: abdisa.accessToken,
          body: { approvalRoundId: approvalRound.id, expenseRevisionNumber: approvalRound.revisionNumber },
        },
      );
      assert.equal(a3.status, 200);
      assert.equal(a3.json.expenseStatus, "approved");
      assert.equal(a3.json.approvalRound.status, "approved");
      assert.ok(a3.json.approvalRound.completedAt);

      // Verify DB state and GET /approvals
      const [dbExp] = await sql`
        SELECT status FROM public.expenses WHERE id = ${exp.id}
      `;
      assert.equal(dbExp.status, "approved");

      const approvalsRows = await sql`
        SELECT founder_user_id, decision
        FROM public.expense_approvals
        WHERE approval_round_id = ${approvalRound.id}
      `;
      assert.equal(approvalsRows.length, 3);
      assert.ok(approvalsRows.every((r) => r.decision === "approved"));

      const histRes = await apiRequest(
        apiBaseUrl,
        `/api/v1/businesses/${businessAId}/expenses/${exp.id}/approvals`,
        { token: abdurahman.accessToken },
      );
      assert.equal(histRes.status, 200);
      assert.equal(histRes.json.approvalRounds.length, 1);
    });

    await t.test("D & E. Rejection blocks approval, prevents subsequent approvals, and blocks conflicting decisions", async () => {
      const exp = await createDraftExpense(apiBaseUrl, businessAId, kenenisa.accessToken, {
        ref: `EXP-D-REJ-${runId}`,
        amount: "450.00",
        categoryId: categoryA.id,
      });
      const { approvalRound } = await setFundingAndSubmit(
        apiBaseUrl,
        businessAId,
        exp.id,
        kenenisa.accessToken,
      );

      // Kenenisa approves first
      const a1 = await apiRequest(
        apiBaseUrl,
        `/api/v1/businesses/${businessAId}/expenses/${exp.id}/approve`,
        {
          method: "POST",
          token: kenenisa.accessToken,
          body: { approvalRoundId: approvalRound.id, expenseRevisionNumber: approvalRound.revisionNumber },
        },
      );
      assert.equal(a1.status, 200);

      // Kenenisa cannot reject after approving
      const flipKenenisa = await apiRequest(
        apiBaseUrl,
        `/api/v1/businesses/${businessAId}/expenses/${exp.id}/reject`,
        {
          method: "POST",
          token: kenenisa.accessToken,
          body: {
            approvalRoundId: approvalRound.id,
            expenseRevisionNumber: approvalRound.revisionNumber,
            comment: "Changed mind",
          },
        },
      );
      assert.equal(flipKenenisa.status, 409);

      // Abdurahman rejects -> round & expense become rejected
      const r2 = await apiRequest(
        apiBaseUrl,
        `/api/v1/businesses/${businessAId}/expenses/${exp.id}/reject`,
        {
          method: "POST",
          token: abdurahman.accessToken,
          body: {
            approvalRoundId: approvalRound.id,
            expenseRevisionNumber: approvalRound.revisionNumber,
            comment: "Missing quote",
          },
        },
      );
      assert.equal(r2.status, 200);
      assert.equal(r2.json.expenseStatus, "rejected");
      assert.equal(r2.json.approvalRound.status, "rejected");

      // Duplicate identical rejection is idempotent without duplicating rows
      const r2Dup = await apiRequest(
        apiBaseUrl,
        `/api/v1/businesses/${businessAId}/expenses/${exp.id}/reject`,
        {
          method: "POST",
          token: abdurahman.accessToken,
          body: {
            approvalRoundId: approvalRound.id,
            expenseRevisionNumber: approvalRound.revisionNumber,
            comment: "Missing quote",
          },
        },
      );
      assert.equal(r2Dup.status, 200);
      assert.equal(r2Dup.json.idempotent, true);

      // Abdurahman cannot approve after rejecting
      const flipAbdu = await apiRequest(
        apiBaseUrl,
        `/api/v1/businesses/${businessAId}/expenses/${exp.id}/approve`,
        {
          method: "POST",
          token: abdurahman.accessToken,
          body: { approvalRoundId: approvalRound.id, expenseRevisionNumber: approvalRound.revisionNumber },
        },
      );
      assert.equal(flipAbdu.status, 409);

      // Abdisa cannot approve after the round was rejected
      const a3AfterRej = await apiRequest(
        apiBaseUrl,
        `/api/v1/businesses/${businessAId}/expenses/${exp.id}/approve`,
        {
          method: "POST",
          token: abdisa.accessToken,
          body: { approvalRoundId: approvalRound.id, expenseRevisionNumber: approvalRound.revisionNumber },
        },
      );
      assert.equal(a3AfterRej.status, 409);
    });

    await t.test("F. Revision-bound approval lifecycle: material edit supersedes round 1 and preserves history", async () => {
      const exp = await createDraftExpense(apiBaseUrl, businessAId, kenenisa.accessToken, {
        ref: `EXP-D-REV-${runId}`,
        amount: "600.00",
        categoryId: categoryA.id,
      });
      const { approvalRound: round1 } = await setFundingAndSubmit(
        apiBaseUrl,
        businessAId,
        exp.id,
        kenenisa.accessToken,
      );

      // Kenenisa approves rev 2 (first submitted round)
      const a1Rev1 = await apiRequest(
        apiBaseUrl,
        `/api/v1/businesses/${businessAId}/expenses/${exp.id}/approve`,
        {
          method: "POST",
          token: kenenisa.accessToken,
          body: { approvalRoundId: round1.id, expenseRevisionNumber: round1.revisionNumber },
        },
      );
      assert.equal(a1Rev1.status, 200);

      // Material edit increments revision, returns to draft, supersedes round 1
      const editRes = await apiRequest(
        apiBaseUrl,
        `/api/v1/businesses/${businessAId}/expenses/${exp.id}`,
        {
          method: "PATCH",
          token: kenenisa.accessToken,
          body: { amount: "750.00" },
        },
      );
      assert.equal(editRes.status, 200);
      assert.equal(editRes.json.expense.revisionNumber, round1.revisionNumber + 1);
      assert.equal(editRes.json.expense.status, "draft");

      const [dbRound1] = await sql`
        SELECT status FROM public.expense_approval_rounds WHERE id = ${round1.id}
      `;
      assert.equal(dbRound1.status, "superseded");

      // Old approval in round 1 remains historically preserved
      const [dbA1Rev1] = await sql`
        SELECT decision FROM public.expense_approvals
        WHERE approval_round_id = ${round1.id} AND founder_user_id = ${kenenisa.user.id}
      `;
      assert.equal(dbA1Rev1.decision, "approved");

      // Superseded round 1 cannot receive additional approvals
      const staleApprove = await apiRequest(
        apiBaseUrl,
        `/api/v1/businesses/${businessAId}/expenses/${exp.id}/approve`,
        {
          method: "POST",
          token: abdurahman.accessToken,
          body: { approvalRoundId: round1.id, expenseRevisionNumber: round1.revisionNumber },
        },
      );
      assert.equal(staleApprove.status, 409);

      // Submit next revision
      const sub2 = await apiRequest(
        apiBaseUrl,
        `/api/v1/businesses/${businessAId}/expenses/${exp.id}/submit`,
        { method: "POST", token: kenenisa.accessToken },
      );
      assert.equal(sub2.status, 201);
      const round2 = sub2.json.approvalRound;
      assert.equal(round2.revisionNumber, round1.revisionNumber + 1);
      assert.notEqual(round2.id, round1.id);

      // Confirm rev 1 approval does NOT count toward rev 2 (all 3 are pending)
      const rev2Approvals = await sql`
        SELECT decision FROM public.expense_approvals WHERE approval_round_id = ${round2.id}
      `;
      assert.equal(rev2Approvals.length, 3);
      assert.ok(rev2Approvals.every((r) => r.decision === "pending"));

      // All 3 founders approve round 2
      for (const f of [kenenisa, abdurahman, abdisa]) {
        const res = await apiRequest(
          apiBaseUrl,
          `/api/v1/businesses/${businessAId}/expenses/${exp.id}/approve`,
          {
            method: "POST",
            token: f.accessToken,
            body: { approvalRoundId: round2.id, expenseRevisionNumber: round2.revisionNumber },
          },
        );
        assert.equal(res.status, 200);
      }

      const [finalExp] = await sql`
        SELECT status, revision_number FROM public.expenses WHERE id = ${exp.id}
      `;
      assert.equal(finalExp.status, "approved");
      assert.equal(finalExp.revision_number, round2.revisionNumber);
    });

    await t.test("G. Business isolation and authorization", async () => {
      const exp = await createDraftExpense(apiBaseUrl, businessAId, kenenisa.accessToken, {
        ref: `EXP-D-AUTH-${runId}`,
        amount: "200.00",
        categoryId: categoryA.id,
      });
      const { approvalRound } = await setFundingAndSubmit(
        apiBaseUrl,
        businessAId,
        exp.id,
        kenenisa.accessToken,
      );

      for (const unauthorized of [outsider, b1]) {
        const g = await apiRequest(
          apiBaseUrl,
          `/api/v1/businesses/${businessAId}/expenses/${exp.id}/approvals`,
          { token: unauthorized.accessToken },
        );
        assert.equal(g.status, 403);

        const ap = await apiRequest(
          apiBaseUrl,
          `/api/v1/businesses/${businessAId}/expenses/${exp.id}/approve`,
          {
            method: "POST",
            token: unauthorized.accessToken,
            body: { approvalRoundId: approvalRound.id, expenseRevisionNumber: 1 },
          },
        );
        assert.equal(ap.status, 403);

        const rj = await apiRequest(
          apiBaseUrl,
          `/api/v1/businesses/${businessAId}/expenses/${exp.id}/reject`,
          {
            method: "POST",
            token: unauthorized.accessToken,
            body: { approvalRoundId: approvalRound.id, expenseRevisionNumber: 1 },
          },
        );
        assert.equal(rj.status, 403);
      }

      // Cross-business URL with Business A expenseId rejected (404)
      const crossBiz = await apiRequest(
        apiBaseUrl,
        `/api/v1/businesses/${businessBId}/expenses/${exp.id}/approve`,
        {
          method: "POST",
          token: b1.accessToken,
          body: { approvalRoundId: approvalRound.id, expenseRevisionNumber: 1 },
        },
      );
      assert.equal(crossBiz.status, 404);
    });

    await t.test("H. Concurrency: parallel approvals, duplicate approvals, approval vs rejection, approval vs edit", async () => {
      // 1. Concurrent approvals from two founders + duplicate from same founder
      const exp1 = await createDraftExpense(apiBaseUrl, businessAId, kenenisa.accessToken, {
        ref: `EXP-D-CONC1-${runId}`,
        amount: "300.00",
        categoryId: categoryA.id,
      });
      const { approvalRound: r1 } = await setFundingAndSubmit(
        apiBaseUrl,
        businessAId,
        exp1.id,
        kenenisa.accessToken,
      );

      const [c1a, c1b, c2] = await Promise.all([
        apiRequest(apiBaseUrl, `/api/v1/businesses/${businessAId}/expenses/${exp1.id}/approve`, {
          method: "POST",
          token: kenenisa.accessToken,
          body: { approvalRoundId: r1.id, expenseRevisionNumber: r1.revisionNumber },
        }),
        apiRequest(apiBaseUrl, `/api/v1/businesses/${businessAId}/expenses/${exp1.id}/approve`, {
          method: "POST",
          token: kenenisa.accessToken,
          body: { approvalRoundId: r1.id, expenseRevisionNumber: r1.revisionNumber },
        }),
        apiRequest(apiBaseUrl, `/api/v1/businesses/${businessAId}/expenses/${exp1.id}/approve`, {
          method: "POST",
          token: abdurahman.accessToken,
          body: { approvalRoundId: r1.id, expenseRevisionNumber: r1.revisionNumber },
        }),
      ]);
      assert.equal(c1a.status, 200);
      assert.equal(c1b.status, 200);
      assert.equal(c2.status, 200);

      // 2. Approval racing with rejection
      const exp2 = await createDraftExpense(apiBaseUrl, businessAId, kenenisa.accessToken, {
        ref: `EXP-D-CONC2-${runId}`,
        amount: "300.00",
        categoryId: categoryA.id,
      });
      const { approvalRound: r2 } = await setFundingAndSubmit(
        apiBaseUrl,
        businessAId,
        exp2.id,
        kenenisa.accessToken,
      );
      const [raceApp, raceRej] = await Promise.all([
        apiRequest(apiBaseUrl, `/api/v1/businesses/${businessAId}/expenses/${exp2.id}/approve`, {
          method: "POST",
          token: kenenisa.accessToken,
          body: { approvalRoundId: r2.id, expenseRevisionNumber: r2.revisionNumber },
        }),
        apiRequest(apiBaseUrl, `/api/v1/businesses/${businessAId}/expenses/${exp2.id}/reject`, {
          method: "POST",
          token: abdurahman.accessToken,
          body: { approvalRoundId: r2.id, expenseRevisionNumber: r2.revisionNumber, comment: "Race reject" },
        }),
      ]);
      // Either approve ran first (200) and reject ran second (200 -> rejected),
      // OR reject ran first (200 -> rejected) and approve ran second (409).
      assert.equal(raceRej.status, 200);
      assert.ok(raceApp.status === 200 || raceApp.status === 409);
      const [dbExp2] = await sql`SELECT status FROM public.expenses WHERE id = ${exp2.id}`;
      assert.equal(dbExp2.status, "rejected");

      // 3. Approval racing with material edit
      const exp3 = await createDraftExpense(apiBaseUrl, businessAId, kenenisa.accessToken, {
        ref: `EXP-D-CONC3-${runId}`,
        amount: "300.00",
        categoryId: categoryA.id,
      });
      const { approvalRound: r3 } = await setFundingAndSubmit(
        apiBaseUrl,
        businessAId,
        exp3.id,
        kenenisa.accessToken,
      );
      const [raceApprove3, raceEdit3] = await Promise.all([
        apiRequest(apiBaseUrl, `/api/v1/businesses/${businessAId}/expenses/${exp3.id}/approve`, {
          method: "POST",
          token: abdurahman.accessToken,
          body: { approvalRoundId: r3.id, expenseRevisionNumber: r3.revisionNumber },
        }),
        apiRequest(apiBaseUrl, `/api/v1/businesses/${businessAId}/expenses/${exp3.id}`, {
          method: "PATCH",
          token: kenenisa.accessToken,
          body: { amount: "350.00" },
        }),
      ]);
      assert.equal(raceEdit3.status, 200);
      assert.ok(raceApprove3.status === 200 || raceApprove3.status === 409);
      const [dbExp3] = await sql`
        SELECT status, revision_number FROM public.expenses WHERE id = ${exp3.id}
      `;
      assert.equal(dbExp3.status, "draft");
      assert.equal(dbExp3.revision_number, r3.revisionNumber + 1);
      const [dbRound3] = await sql`
        SELECT status FROM public.expense_approval_rounds WHERE id = ${r3.id}
      `;
      assert.equal(dbRound3.status, "superseded");
    });

    await t.test("I. Audit integrity: actor attribution and immutable approval history", async () => {
      const exp = await createDraftExpense(apiBaseUrl, businessAId, kenenisa.accessToken, {
        ref: `EXP-D-AUD-${runId}`,
        amount: "150.00",
        categoryId: categoryA.id,
      });
      const { approvalRound } = await setFundingAndSubmit(
        apiBaseUrl,
        businessAId,
        exp.id,
        kenenisa.accessToken,
      );

      for (const f of [kenenisa, abdurahman, abdisa]) {
        const res = await apiRequest(
          apiBaseUrl,
          `/api/v1/businesses/${businessAId}/expenses/${exp.id}/approve`,
          {
            method: "POST",
            token: f.accessToken,
            body: { approvalRoundId: approvalRound.id, expenseRevisionNumber: approvalRound.revisionNumber },
          },
        );
        assert.equal(res.status, 200);
      }

      // Failed outsider attempt must not create any audit row
      await apiRequest(
        apiBaseUrl,
        `/api/v1/businesses/${businessAId}/expenses/${exp.id}/approve`,
        {
          method: "POST",
          token: outsider.accessToken,
          body: { approvalRoundId: approvalRound.id, expenseRevisionNumber: approvalRound.revisionNumber },
        },
      );

      const audits = await sql`
        SELECT action, actor_user_id, entity_id
        FROM public.audit_logs
        WHERE business_id = ${businessAId} AND entity_id = ${exp.id}
        ORDER BY created_at ASC
      `;
      assert.ok(audits.some((a) => a.action === "expense.submitted_for_approval" && a.actor_user_id === kenenisa.user.id));
      for (const f of [kenenisa, abdurahman, abdisa]) {
        assert.ok(
          audits.some((a) => a.action === "expense.approval_decided" && a.actor_user_id === f.user.id),
          `Missing approval_decided audit for founder ${f.user.id}`,
        );
      }
      assert.ok(audits.some((a) => a.action === "expense.approved" && a.actor_user_id === abdisa.user.id));
      assert.ok(!audits.some((a) => a.actor_user_id === outsider.user.id));

      // Approval history cannot be mutated or deleted in DB
      await assert.rejects(
        () =>
          sql`DELETE FROM public.expense_approvals WHERE approval_round_id = ${approvalRound.id}`,
        /retained permanently/,
      );
      await assert.rejects(
        () =>
          sql`DELETE FROM public.expense_approval_rounds WHERE id = ${approvalRound.id}`,
        /retained permanently/,
      );
    });
  } finally {
    await goTrue.close();
    await sql.end();
  }
});
