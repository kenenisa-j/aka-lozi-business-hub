import assert from "node:assert/strict";
import crypto from "node:crypto";
import test from "node:test";
import { apiRequest, createIntegrationSql } from "./helpers/http-auth.mjs";
import { setupStandardTestWorkspaces } from "./helpers/workspace.mjs";
import { startMockGoTrueServer } from "./mock-gotrue-server.mjs";

const apiBaseUrl = process.env.TEST_API_BASE_URL;
const mockGoTruePort = Number(process.env.TEST_GOTRUE_PORT || "55433");

function parseCents(amountStr) {
  const [whole, frac = ""] = String(amountStr).split(".");
  return BigInt(whole) * 100n + BigInt(frac.padEnd(2, "0").slice(0, 2));
}

test("Phase C: expense creation, retrieval, editing, items, revision invalidation, and audit history", async (t) => {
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
    const ctx = await setupStandardTestWorkspaces(sql, apiBaseUrl, "phase-c");
    const {
      runId,
      businessAId,
      businessBId,
      foundersA: { kenenisa, abdurahman },
      outsider,
      foundersB: { b1 },
      categoryA,
    } = ctx;

    // Create a category in Business B to test cross-business category rejection
    const catBRes = await apiRequest(
      apiBaseUrl,
      `/api/v1/businesses/${businessBId}/expense-categories`,
      {
        method: "POST",
        token: b1.accessToken,
        body: { name: `BizB Cat ${runId}` },
      },
    );
    assert.equal(catBRes.status, 201);
    const categoryB = catBRes.json.category;

    let expenseId;
    const initialRef = `EXP-C-${runId}-001`;

    await t.test("1. Expense creation succeeds with valid ETB amount and persists audit record", async () => {
      const res = await apiRequest(
        apiBaseUrl,
        `/api/v1/businesses/${businessAId}/expenses`,
        {
          method: "POST",
          token: kenenisa.accessToken,
          body: {
            referenceNumber: initialRef,
            description: "Raw peanuts purchase batch 1",
            categoryId: categoryA.id,
            amount: "900.00",
            expenseDate: "2026-12-16",
          },
        },
      );
      assert.equal(res.status, 201, `Expected 201, got ${res.status}: ${res.text}`);
      const exp = res.json.expense;
      assert.equal(exp.businessId, businessAId);
      assert.equal(exp.createdByUserId, kenenisa.user.id);
      assert.equal(exp.amount, "900.00");
      assert.equal(exp.currency, "ETB");
      assert.equal(exp.status, "draft");
      assert.equal(exp.revisionNumber, 1);
      expenseId = exp.id;

      const [dbExp] = await sql`
        SELECT business_id, created_by_user_id, amount, currency, status, revision_number
        FROM public.expenses
        WHERE id = ${expenseId}
      `;
      assert.equal(dbExp.business_id, businessAId);
      assert.equal(dbExp.created_by_user_id, kenenisa.user.id);
      assert.equal(dbExp.amount, "900.00");
      assert.equal(dbExp.currency, "ETB");

      const [audit] = await sql`
        SELECT actor_user_id, action, entity_type, entity_id
        FROM public.audit_logs
        WHERE business_id = ${businessAId}
          AND entity_id = ${expenseId}
          AND action = 'expense.created'
      `;
      assert.ok(audit);
      assert.equal(audit.actor_user_id, kenenisa.user.id);
    });

    await t.test("2. Expense creation rejects invalid amounts, currency, malformed IDs, and unauthorized callers", async () => {
      const invalidBodies = [
        {
          referenceNumber: `EXP-NEG-${runId}`,
          description: "Negative",
          categoryId: categoryA.id,
          amount: "-10.00",
          expenseDate: "2026-12-16",
        },
        {
          referenceNumber: `EXP-ZERO-${runId}`,
          description: "Zero",
          categoryId: categoryA.id,
          amount: "0.00",
          expenseDate: "2026-12-16",
        },
        {
          referenceNumber: `EXP-PREC-${runId}`,
          description: "Too many decimals",
          categoryId: categoryA.id,
          amount: "10.123",
          expenseDate: "2026-12-16",
        },
        {
          referenceNumber: `EXP-CUR-${runId}`,
          description: "Invalid currency field",
          categoryId: categoryA.id,
          amount: "10.00",
          currency: "USD",
          expenseDate: "2026-12-16",
        },
        {
          referenceNumber: `EXP-MISSING-${runId}`,
          description: "Missing amount",
          categoryId: categoryA.id,
          expenseDate: "2026-12-16",
        },
      ];

      for (const body of invalidBodies) {
        const res = await apiRequest(
          apiBaseUrl,
          `/api/v1/businesses/${businessAId}/expenses`,
          { method: "POST", token: kenenisa.accessToken, body },
        );
        assert.equal(res.status, 400, `Expected 400 for ${body.description}, got ${res.status}`);
      }

      // Malformed businessId
      const badBiz = await apiRequest(
        apiBaseUrl,
        "/api/v1/businesses/not-a-uuid/expenses",
        {
          method: "POST",
          token: kenenisa.accessToken,
          body: invalidBodies[0],
        },
      );
      assert.equal(badBiz.status, 400);

      // Cross-business categoryId rejected (404 active category not found in Business A)
      const crossCat = await apiRequest(
        apiBaseUrl,
        `/api/v1/businesses/${businessAId}/expenses`,
        {
          method: "POST",
          token: kenenisa.accessToken,
          body: {
            referenceNumber: `EXP-XCAT-${runId}`,
            description: "Cross-biz category",
            categoryId: categoryB.id,
            amount: "100.00",
            expenseDate: "2026-12-16",
          },
        },
      );
      assert.equal(crossCat.status, 404);

      // Non-member and Business B founder rejected (403)
      for (const unauthorized of [outsider, b1]) {
        const res = await apiRequest(
          apiBaseUrl,
          `/api/v1/businesses/${businessAId}/expenses`,
          {
            method: "POST",
            token: unauthorized.accessToken,
            body: {
              referenceNumber: `EXP-UNAUTH-${runId}`,
              description: "Unauthorized",
              categoryId: categoryA.id,
              amount: "50.00",
              expenseDate: "2026-12-16",
            },
          },
        );
        assert.equal(res.status, 403);
      }
    });

    await t.test("3. Expense retrieval enforces business isolation and authorization", async () => {
      const listRes = await apiRequest(
        apiBaseUrl,
        `/api/v1/businesses/${businessAId}/expenses`,
        { token: abdurahman.accessToken },
      );
      assert.equal(listRes.status, 200);
      assert.ok(listRes.json.expenses.some((e) => e.id === expenseId));

      const getRes = await apiRequest(
        apiBaseUrl,
        `/api/v1/businesses/${businessAId}/expenses/${expenseId}`,
        { token: abdurahman.accessToken },
      );
      assert.equal(getRes.status, 200);
      assert.equal(getRes.json.expense.id, expenseId);

      // Business B cannot retrieve Business A's expense
      const crossList = await apiRequest(
        apiBaseUrl,
        `/api/v1/businesses/${businessAId}/expenses`,
        { token: b1.accessToken },
      );
      assert.equal(crossList.status, 403);

      const crossGet = await apiRequest(
        apiBaseUrl,
        `/api/v1/businesses/${businessAId}/expenses/${expenseId}`,
        { token: b1.accessToken },
      );
      assert.equal(crossGet.status, 403);

      // Querying Business A's expenseId under Business B's URL returns 404
      const wrongBizGet = await apiRequest(
        apiBaseUrl,
        `/api/v1/businesses/${businessBId}/expenses/${expenseId}`,
        { token: b1.accessToken },
      );
      assert.equal(wrongBizGet.status, 404);
    });

    await t.test("4. Expense editing updates fields, rejects immutable fields, and records audit logs", async () => {
      const patchRes = await apiRequest(
        apiBaseUrl,
        `/api/v1/businesses/${businessAId}/expenses/${expenseId}`,
        {
          method: "PATCH",
          token: abdurahman.accessToken,
          body: { description: "Raw peanuts purchase batch 1 (updated)" },
        },
      );
      assert.equal(patchRes.status, 200);
      assert.equal(
        patchRes.json.expense.description,
        "Raw peanuts purchase batch 1 (updated)",
      );

      // Immutable / disallowed fields rejected by strict schema
      for (const badPatch of [
        { status: "approved" },
        { businessId: businessBId },
        { createdByUserId: b1.user.id },
        { currency: "USD" },
        { revisionNumber: 99 },
      ]) {
        const res = await apiRequest(
          apiBaseUrl,
          `/api/v1/businesses/${businessAId}/expenses/${expenseId}`,
          { method: "PATCH", token: kenenisa.accessToken, body: badPatch },
        );
        assert.equal(res.status, 400);
      }

      const audits = await sql`
        SELECT action, actor_user_id FROM public.audit_logs
        WHERE business_id = ${businessAId} AND entity_id = ${expenseId}
        ORDER BY created_at ASC
      `;
      assert.ok(audits.some((a) => a.action === "expense.updated" && a.actor_user_id === abdurahman.user.id));
    });

    await t.test("5. Expense items: decimal-safe calculation, CRUD, validation, and cross-business rejection", async () => {
      const itemRes = await apiRequest(
        apiBaseUrl,
        `/api/v1/businesses/${businessAId}/expenses/${expenseId}/items`,
        {
          method: "POST",
          token: kenenisa.accessToken,
          body: {
            description: "Grade A Peanuts",
            quantity: "2.500",
            unitCost: "120.40",
          },
        },
      );
      assert.equal(itemRes.status, 201, `Expected 201, got ${itemRes.status}: ${itemRes.text}`);
      const item1 = itemRes.json.item;
      assert.equal(item1.totalCost, "301.00");
      assert.equal(parseCents(item1.totalCost), 30100n);

      // Zero/negative quantity and negative unitCost rejected
      for (const badItem of [
        { description: "Zero qty", quantity: "0", unitCost: "10.00" },
        { description: "Neg qty", quantity: "-1", unitCost: "10.00" },
        { description: "Neg cost", quantity: "1", unitCost: "-5.00" },
      ]) {
        const r = await apiRequest(
          apiBaseUrl,
          `/api/v1/businesses/${businessAId}/expenses/${expenseId}/items`,
          { method: "POST", token: kenenisa.accessToken, body: badItem },
        );
        assert.equal(r.status, 400);
      }

      // Update item
      const updItem = await apiRequest(
        apiBaseUrl,
        `/api/v1/businesses/${businessAId}/expenses/${expenseId}/items/${item1.id}`,
        {
          method: "PATCH",
          token: kenenisa.accessToken,
          body: { quantity: "3.000", unitCost: "300.00" },
        },
      );
      assert.equal(updItem.status, 200);
      assert.equal(updItem.json.item.totalCost, "900.00");

      // List items
      const listItems = await apiRequest(
        apiBaseUrl,
        `/api/v1/businesses/${businessAId}/expenses/${expenseId}/items`,
        { token: abdurahman.accessToken },
      );
      assert.equal(listItems.status, 200);
      assert.equal(listItems.json.items.length, 1);

      // Cross-business item manipulation rejected
      const crossItem = await apiRequest(
        apiBaseUrl,
        `/api/v1/businesses/${businessBId}/expenses/${expenseId}/items`,
        {
          method: "POST",
          token: b1.accessToken,
          body: { description: "Hack", quantity: "1", unitCost: "1.00" },
        },
      );
      assert.equal(crossItem.status, 404);

      // Add a second item and delete it
      const item2Res = await apiRequest(
        apiBaseUrl,
        `/api/v1/businesses/${businessAId}/expenses/${expenseId}/items`,
        {
          method: "POST",
          token: kenenisa.accessToken,
          body: { description: "Temp item", quantity: "1", unitCost: "50.00" },
        },
      );
      assert.equal(item2Res.status, 201);
      const delRes = await apiRequest(
        apiBaseUrl,
        `/api/v1/businesses/${businessAId}/expenses/${expenseId}/items/${item2Res.json.item.id}`,
        { method: "DELETE", token: kenenisa.accessToken },
      );
      assert.equal(delRes.status, 200);
      assert.equal(delRes.json.deleted, true);
    });

    await t.test("6. Material edit after submission invalidates approval round and increments revision", async () => {
      // Set funding treatment and submit for approval
      const ftRes = await apiRequest(
        apiBaseUrl,
        `/api/v1/businesses/${businessAId}/expenses/${expenseId}/funding-treatment`,
        {
          method: "PATCH",
          token: kenenisa.accessToken,
          body: { fundingTreatment: "company_funds" },
        },
      );
      assert.equal(ftRes.status, 200, `Funding treatment failed: ${ftRes.status} ${ftRes.text}`);

      const [beforeSubmit] = await sql`
        SELECT revision_number FROM public.expenses WHERE id = ${expenseId}
      `;
      const idemKey = `submit-${runId}`;
      const subRes = await apiRequest(
        apiBaseUrl,
        `/api/v1/businesses/${businessAId}/expenses/${expenseId}/submit`,
        {
          method: "POST",
          token: kenenisa.accessToken,
          headers: { "Idempotency-Key": idemKey },
        },
      );
      assert.equal(subRes.status, 201, `Submit failed: ${subRes.status} ${subRes.text}`);

      // Idempotent replay with same key returns 200
      const replayRes = await apiRequest(
        apiBaseUrl,
        `/api/v1/businesses/${businessAId}/expenses/${expenseId}/submit`,
        {
          method: "POST",
          token: kenenisa.accessToken,
          headers: { "Idempotency-Key": idemKey },
        },
      );
      assert.equal(replayRes.status, 200);

      // Item mutations blocked while pending_approval (409)
      const blockedItem = await apiRequest(
        apiBaseUrl,
        `/api/v1/businesses/${businessAId}/expenses/${expenseId}/items`,
        {
          method: "POST",
          token: kenenisa.accessToken,
          body: { description: "Blocked", quantity: "1", unitCost: "10.00" },
        },
      );
      assert.equal(blockedItem.status, 409);

      // Material edit on expense returns it to draft, increments revision, and supersedes round
      const matEdit = await apiRequest(
        apiBaseUrl,
        `/api/v1/businesses/${businessAId}/expenses/${expenseId}`,
        {
          method: "PATCH",
          token: kenenisa.accessToken,
          body: { amount: "950.00" },
        },
      );
      assert.equal(matEdit.status, 200);
      assert.equal(matEdit.json.expense.status, "draft");
      assert.equal(
        matEdit.json.expense.revisionNumber,
        beforeSubmit.revision_number + 1,
      );

      const [round] = await sql`
        SELECT status FROM public.expense_approval_rounds
        WHERE business_id = ${businessAId}
          AND expense_id = ${expenseId}
          AND revision_number = ${beforeSubmit.revision_number}
      `;
      assert.equal(round.status, "superseded");
    });

    await t.test("7. Concurrent duplicate referenceNumber creation creates only one expense", async () => {
      const dupRef = `EXP-CONC-${runId}`;
      const [r1, r2] = await Promise.all([
        apiRequest(apiBaseUrl, `/api/v1/businesses/${businessAId}/expenses`, {
          method: "POST",
          token: kenenisa.accessToken,
          body: {
            referenceNumber: dupRef,
            description: "Concurrent A",
            categoryId: categoryA.id,
            amount: "100.00",
            expenseDate: "2026-12-16",
          },
        }),
        apiRequest(apiBaseUrl, `/api/v1/businesses/${businessAId}/expenses`, {
          method: "POST",
          token: abdurahman.accessToken,
          body: {
            referenceNumber: dupRef,
            description: "Concurrent B",
            categoryId: categoryA.id,
            amount: "100.00",
            expenseDate: "2026-12-16",
          },
        }),
      ]);

      const statuses = [r1.status, r2.status].sort();
      assert.deepEqual(statuses, [201, 409]);

      const rows = await sql`
        SELECT id FROM public.expenses
        WHERE business_id = ${businessAId} AND reference_number = ${dupRef}
      `;
      assert.equal(rows.length, 1);
    });
  } finally {
    await goTrue.close();
    await sql.end();
  }
});
