import assert from "node:assert/strict";
import crypto from "node:crypto";
import test from "node:test";
import { apiRequest, createIntegrationSql } from "./helpers/http-auth.mjs";
import { setupStandardTestWorkspaces } from "./helpers/workspace.mjs";
import { startMockGoTrueServer, signTestJwt } from "./mock-gotrue-server.mjs";

const apiBaseUrl = process.env.TEST_API_BASE_URL;
const mockGoTruePort = Number(process.env.TEST_GOTRUE_PORT || "55433");

test("Phase I: authorization, permissions, three-founder equality, isolation, RLS, and audit integrity", async (t) => {
  if (!apiBaseUrl) {
    throw new Error("TEST_API_BASE_URL is required (e.g. http://127.0.0.1:3000)");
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
    const ctx = await setupStandardTestWorkspaces(sql, apiBaseUrl, "phase-i");
    const {
      runId,
      businessAId,
      businessBId,
      categoryA,
      financialAccountA,
      foundersA: { kenenisa, abdurahman, abdisa },
      outsider,
      foundersB: { b1 },
    } = ctx;
    const categoryAId = categoryA.id;
    const accountAId = financialAccountA.id;

    // Seed Business B category and ledger account for cross-business FK isolation checks
    const catBRes = await apiRequest(
      apiBaseUrl,
      `/api/v1/businesses/${businessBId}/expense-categories`,
      {
        method: "POST",
        token: b1.accessToken,
        body: {
          name: `Biz B Category ${runId}`,
          description: "Isolated category",
        },
      },
    );
    assert.equal(catBRes.status, 201);
    const categoryBId = catBRes.json.category.id;

    const coaBRes = await apiRequest(
      apiBaseUrl,
      `/api/v1/businesses/${businessBId}/chart-of-accounts`,
      { token: b1.accessToken },
    );
    assert.equal(coaBRes.status, 200);
    const accountBId = coaBRes.json.accounts[0].id;

    // Seed baseline inventory item and supplier in Business A and Business B
    const itemARes = await apiRequest(
      apiBaseUrl,
      `/api/v1/businesses/${businessAId}/inventory-items`,
      {
        method: "POST",
        token: kenenisa.accessToken,
        body: {
          itemCode: `I-ITEM-A-${runId.slice(0, 6).toUpperCase()}`,
          name: "Phase I Test Item A",
          category: "peanuts",
          baseUnit: "kg",
        },
      },
    );
    assert.equal(itemARes.status, 201);
    const itemAId = itemARes.json.item.id;

    const supplierBRes = await apiRequest(
      apiBaseUrl,
      `/api/v1/businesses/${businessBId}/suppliers`,
      {
        method: "POST",
        token: b1.accessToken,
        body: {
          name: "Business B Supplier",
        },
      },
    );
    assert.equal(supplierBRes.status, 201);
    const supplierBId = supplierBRes.json.supplier.id;

    const itemBRes = await apiRequest(
      apiBaseUrl,
      `/api/v1/businesses/${businessBId}/inventory-items`,
      {
        method: "POST",
        token: b1.accessToken,
        body: {
          itemCode: `I-ITEM-B-${runId.slice(0, 6).toUpperCase()}`,
          name: "Phase I Test Item B",
          category: "peanuts",
          baseUnit: "kg",
        },
      },
    );
    assert.equal(itemBRes.status, 201);
    const itemBId = itemBRes.json.item.id;

    await t.test(
      "1. Authentication enforcement across major modules (missing, malformed, expired, invalid, outsider, no secret leakage)",
      async () => {
        const protectedGets = [
          "/api/auth/me",
          `/api/v1/businesses/${businessAId}/expenses`,
          `/api/v1/businesses/${businessAId}/financial-accounts`,
          `/api/v1/businesses/${businessAId}/journal-entries`,
          `/api/v1/businesses/${businessAId}/suppliers`,
          `/api/v1/businesses/${businessAId}/purchase-orders`,
          `/api/v1/businesses/${businessAId}/inventory-items`,
          `/api/v1/businesses/${businessAId}/inventory-items/${itemAId}`,
          `/api/v1/businesses/${businessAId}/inventory-items/${itemAId}/stock-movements`,
          `/api/v1/businesses/${businessAId}/reimbursements`,
        ];

        const expiredToken = signTestJwt({
          sub: kenenisa.user.id,
          email: kenenisa.user.email,
          role: "authenticated",
          exp: Math.floor(Date.now() / 1000) - 60,
        });
        const tamperedToken = `${kenenisa.accessToken.slice(0, -4)}zzzz`;

        for (const path of protectedGets) {
          const noAuth = await apiRequest(apiBaseUrl, path);
          assert.equal(noAuth.status, 401, `Expected 401 without auth on ${path}`);

          const malformed = await apiRequest(apiBaseUrl, path, {
            headers: { Authorization: "Basic dGVzdDp0ZXN0" },
          });
          assert.equal(malformed.status, 401, `Expected 401 for malformed header on ${path}`);

          const expired = await apiRequest(apiBaseUrl, path, {
            token: expiredToken,
          });
          assert.equal(expired.status, 401, `Expected 401 for expired token on ${path}`);

          const tampered = await apiRequest(apiBaseUrl, path, {
            token: tamperedToken,
          });
          assert.equal(tampered.status, 401, `Expected 401 for tampered token on ${path}`);

          if (path !== "/api/auth/me") {
            const outsiderRes = await apiRequest(apiBaseUrl, path, {
              token: outsider.accessToken,
            });
            assert.equal(outsiderRes.status, 403, `Expected 403 for outsider on ${path}`);
            assert.ok(
              !/postgres|select\s+|insert\s+|password|service_role/i.test(
                outsiderRes.text,
              ),
              "Error body must not expose SQL or internal secrets",
            );
          }
        }

        // Revoked token after logout
        const tempEmail = `phase-i-logout-${runId}@local.test`;
        const reg = await apiRequest(apiBaseUrl, "/api/auth/register", {
          method: "POST",
          body: {
            email: tempEmail,
            password: "StrongPassword!123",
            fullName: "Phase I Logout Check",
          },
        });
        assert.equal(reg.status, 201);
        const tempToken = reg.json.data.session.accessToken;

        const logoutRes = await apiRequest(apiBaseUrl, "/api/auth/logout", {
          method: "POST",
          token: tempToken,
        });
        assert.equal(logoutRes.status, 200);

        const afterLogout = await apiRequest(apiBaseUrl, "/api/auth/me", {
          token: tempToken,
        });
        assert.equal(afterLogout.status, 401);
      },
    );

    await t.test(
      "2. Three-founder equality: Kenenisa, Abdurahman, and Abdisa have equal read/write authority",
      async () => {
        const founders = [
          { name: "Kenenisa", actor: kenenisa },
          { name: "Abdurahman", actor: abdurahman },
          { name: "Abdisa", actor: abdisa },
        ];

        for (const { name, actor } of founders) {
          for (const path of [
            `/api/v1/businesses/${businessAId}/expenses`,
            `/api/v1/businesses/${businessAId}/financial-accounts`,
            `/api/v1/businesses/${businessAId}/chart-of-accounts`,
            `/api/v1/businesses/${businessAId}/journal-entries`,
            `/api/v1/businesses/${businessAId}/suppliers`,
            `/api/v1/businesses/${businessAId}/purchase-orders`,
            `/api/v1/businesses/${businessAId}/inventory-items`,
          ]) {
            const res = await apiRequest(apiBaseUrl, path, {
              token: actor.accessToken,
            });
            assert.equal(res.status, 200, `${name} should read ${path}`);
          }

          // Each founder can independently create an expense
          const expRes = await apiRequest(
            apiBaseUrl,
            `/api/v1/businesses/${businessAId}/expenses`,
            {
              method: "POST",
              token: actor.accessToken,
              body: {
                referenceNumber: `PI-EQ-${name.toUpperCase()}-${runId.slice(0, 6)}`,
                description: `Equality check by ${name}`,
                categoryId: categoryAId,
                amount: "150.00",
                expenseDate: "2026-03-10",
              },
            },
          );
          assert.equal(expRes.status, 201, `${name} should create expense`);
          assert.equal(expRes.json.expense.createdByUserId, actor.user.id);
        }
      },
    );

    await t.test(
      "3. Cross-business isolation across URLs and foreign-key body references",
      async () => {
        // Business B founder cannot access Business A endpoints
        for (const req of [
          {
            method: "GET",
            path: `/api/v1/businesses/${businessAId}/expenses`,
          },
          {
            method: "POST",
            path: `/api/v1/businesses/${businessAId}/expenses`,
            body: {
              referenceNumber: `PI-CROSS-${runId}`,
              description: "Cross-biz attack",
              categoryId: categoryAId,
              amount: "100.00",
              expenseDate: "2026-03-10",
            },
          },
          {
            method: "GET",
            path: `/api/v1/businesses/${businessAId}/financial-accounts/${accountAId}`,
          },
          {
            method: "GET",
            path: `/api/v1/businesses/${businessAId}/journal-entries`,
          },
          {
            method: "GET",
            path: `/api/v1/businesses/${businessAId}/inventory-items/${itemAId}`,
          },
          {
            method: "POST",
            path: `/api/v1/businesses/${businessAId}/inventory-items/${itemAId}/opening-stock`,
            headers: { "Idempotency-Key": `cross-open-${runId}` },
            body: { quantity: "5.000", unitCost: "10.00" },
          },
        ]) {
          const res = await apiRequest(apiBaseUrl, req.path, {
            method: req.method,
            token: b1.accessToken,
            headers: req.headers,
            body: req.body,
          });
          assert.equal(res.status, 403, `b1 must get 403 on ${req.method} ${req.path}`);
        }

        // Business A founder cannot reference Business B categoryId or supplierId or itemId
        const crossCatExp = await apiRequest(
          apiBaseUrl,
          `/api/v1/businesses/${businessAId}/expenses`,
          {
            method: "POST",
            token: kenenisa.accessToken,
            body: {
              referenceNumber: `PI-FK-CAT-${runId}`,
              description: "Cross-biz category",
              categoryId: categoryBId,
              amount: "100.00",
              expenseDate: "2026-03-10",
            },
          },
        );
        assert.ok([404, 409].includes(crossCatExp.status));

        const crossPo = await apiRequest(
          apiBaseUrl,
          `/api/v1/businesses/${businessAId}/purchase-orders`,
          {
            method: "POST",
            token: kenenisa.accessToken,
            headers: { "Idempotency-Key": `cross-po-${runId}` },
            body: {
              supplierId: supplierBId,
              orderDate: "2026-03-10",
              items: [
                {
                  category: "peanuts",
                  inventoryItemId: itemBId,
                  ledgerAccountId: accountBId,
                  description: "Cross-biz PO line",
                  quantity: "1.000",
                  unit: "kg",
                  unitPrice: "50.00",
                  discountAmount: "0.00",
                  taxAmount: "0.00",
                },
              ],
            },
          },
        );
        assert.ok([400, 404, 409].includes(crossPo.status));
      },
    );

    await t.test(
      "4. Permission enforcement, non-partner staff restrictions, and membership revocation",
      async () => {
        // Assign outsider as active 'staff' in Business A with 0 shares (valid under 3-founder invariant)
        await sql`
          INSERT INTO public.business_members (
            business_id, user_id, role, ownership_shares, status
          )
          VALUES (
            ${businessAId}, ${outsider.user.id}, 'staff', 0, 'active'
          )
        `;

        // Staff CAN create an expense (has 'expenses.create') and view inventory (has 'inventory.view')
        const staffExp = await apiRequest(
          apiBaseUrl,
          `/api/v1/businesses/${businessAId}/expenses`,
          {
            method: "POST",
            token: outsider.accessToken,
            body: {
              referenceNumber: `PI-STAFF-${runId.slice(0, 6)}`,
              description: "Staff submitted expense",
              categoryId: categoryAId,
              amount: "75.00",
              expenseDate: "2026-03-10",
            },
          },
        );
        assert.equal(staffExp.status, 201);

        const staffInvView = await apiRequest(
          apiBaseUrl,
          `/api/v1/businesses/${businessAId}/inventory-items/${itemAId}`,
          { token: outsider.accessToken },
        );
        assert.equal(staffInvView.status, 200);

        // Staff CANNOT manage finance, view journal entries, manage inventory, or approve expenses
        for (const denied of [
          {
            method: "POST",
            path: `/api/v1/businesses/${businessAId}/financial-accounts`,
            body: { name: "Staff Account", accountType: "cash", openingBalance: "0.00" },
          },
          {
            method: "GET",
            path: `/api/v1/businesses/${businessAId}/journal-entries`,
          },
          {
            method: "POST",
            path: `/api/v1/businesses/${businessAId}/inventory-items/${itemAId}/opening-stock`,
            headers: { "Idempotency-Key": `staff-open-${runId}` },
            body: { quantity: "5.000", unitCost: "10.00" },
          },
          {
            method: "PATCH",
            path: `/api/v1/businesses/${businessAId}/inventory-items/${itemAId}`,
            body: { name: "Tampered by staff" },
          },
        ]) {
          const res = await apiRequest(apiBaseUrl, denied.path, {
            method: denied.method,
            token: outsider.accessToken,
            headers: denied.headers,
            body: denied.body,
          });
          assert.equal(res.status, 403, `Staff must get 403 on ${denied.method} ${denied.path}`);
        }

        // Suspend staff membership and verify immediate revocation across previously allowed endpoints
        await sql`
          UPDATE public.business_members
             SET status = 'suspended'
           WHERE business_id = ${businessAId}
             AND user_id = ${outsider.user.id}
        `;

        const revokedView = await apiRequest(
          apiBaseUrl,
          `/api/v1/businesses/${businessAId}/inventory-items/${itemAId}`,
          { token: outsider.accessToken },
        );
        assert.equal(revokedView.status, 403);

        const revokedCreate = await apiRequest(
          apiBaseUrl,
          `/api/v1/businesses/${businessAId}/expenses`,
          {
            method: "POST",
            token: outsider.accessToken,
            body: {
              referenceNumber: `PI-REVOKED-${runId.slice(0, 6)}`,
              description: "Suspended staff attempt",
              categoryId: categoryAId,
              amount: "50.00",
              expenseDate: "2026-03-10",
            },
          },
        );
        assert.equal(revokedCreate.status, 403);
      },
    );

    await t.test(
      "5. Approval workflow security, forged actor/status rejection, and concurrent approval vs rejection",
      async () => {
        // Forged fields rejected by .strict() schemas
        const forgedExpense = await apiRequest(
          apiBaseUrl,
          `/api/v1/businesses/${businessAId}/expenses`,
          {
            method: "POST",
            token: kenenisa.accessToken,
            body: {
              referenceNumber: `PI-FORGED-${runId.slice(0, 6)}`,
              description: "Forged actor test",
              categoryId: categoryAId,
              amount: "200.00",
              expenseDate: "2026-03-10",
              createdByUserId: abdurahman.user.id,
              status: "approved",
            },
          },
        );
        assert.equal(forgedExpense.status, 400);

        // Create valid expense and submit
        const expRes = await apiRequest(
          apiBaseUrl,
          `/api/v1/businesses/${businessAId}/expenses`,
          {
            method: "POST",
            token: kenenisa.accessToken,
            body: {
              referenceNumber: `PI-APP-${runId.slice(0, 6)}`,
              description: "Approval security test",
              categoryId: categoryAId,
              amount: "300.00",
              expenseDate: "2026-03-10",
            },
          },
        );
        assert.equal(expRes.status, 201);
        const expId = expRes.json.expense.id;

        const fundingRes = await apiRequest(
          apiBaseUrl,
          `/api/v1/businesses/${businessAId}/expenses/${expId}/funding-treatment`,
          {
            method: "PATCH",
            token: kenenisa.accessToken,
            body: { fundingTreatment: "company_funds" },
          },
        );
        assert.equal(fundingRes.status, 200);

        const submitRes = await apiRequest(
          apiBaseUrl,
          `/api/v1/businesses/${businessAId}/expenses/${expId}/submit`,
          { method: "POST", token: kenenisa.accessToken },
        );
        assert.equal(submitRes.status, 201);
        const approvalRoundId = submitRes.json.approvalRound?.id;
        const expenseRevisionNumber =
          submitRes.json.approvalRound?.revisionNumber;
        assert.ok(approvalRoundId, "submit must return approvalRound.id");
        assert.ok(
          Number.isInteger(expenseRevisionNumber),
          "submit must return approvalRound.revisionNumber",
        );

        // Creator approves -> still pending_approval (cannot bypass 3-founder rule)
        const app1 = await apiRequest(
          apiBaseUrl,
          `/api/v1/businesses/${businessAId}/expenses/${expId}/approve`,
          {
            method: "POST",
            token: kenenisa.accessToken,
            body: { approvalRoundId, expenseRevisionNumber },
          },
        );
        assert.equal(app1.status, 200, app1.text);
        assert.equal(app1.json.expenseStatus, "pending_approval");

        // Duplicate approval by Kenenisa cannot advance count
        const dupApp = await apiRequest(
          apiBaseUrl,
          `/api/v1/businesses/${businessAId}/expenses/${expId}/approve`,
          {
            method: "POST",
            token: kenenisa.accessToken,
            body: { approvalRoundId, expenseRevisionNumber },
          },
        );
        assert.equal(dupApp.status, 200, dupApp.text);
        assert.equal(dupApp.json.expenseStatus, "pending_approval");

        // Concurrent approval by Abdisa and rejection by Abdurahman -> consistent final state
        const [abdisaRes, abdurahmanRes] = await Promise.all([
          apiRequest(
            apiBaseUrl,
            `/api/v1/businesses/${businessAId}/expenses/${expId}/approve`,
            {
              method: "POST",
              token: abdisa.accessToken,
              body: { approvalRoundId, expenseRevisionNumber },
            },
          ),
          apiRequest(
            apiBaseUrl,
            `/api/v1/businesses/${businessAId}/expenses/${expId}/reject`,
            {
              method: "POST",
              token: abdurahman.accessToken,
              body: {
                approvalRoundId,
                expenseRevisionNumber,
                comment: "Not authorized",
              },
            },
          ),
        ]);
        assert.ok([200, 409].includes(abdisaRes.status));
        assert.ok([200, 409].includes(abdurahmanRes.status));

        const finalExp = await apiRequest(
          apiBaseUrl,
          `/api/v1/businesses/${businessAId}/expenses/${expId}`,
          { token: kenenisa.accessToken },
        );
        assert.equal(finalExp.status, 200);
        assert.equal(finalExp.json.expense.status, "rejected");

        // Cannot pay a rejected expense
        const payRejected = await apiRequest(
          apiBaseUrl,
          `/api/v1/businesses/${businessAId}/expenses/${expId}/payments`,
          {
            method: "POST",
            token: kenenisa.accessToken,
            headers: { "Idempotency-Key": `pay-rej-${runId}` },
            body: {
              financialAccountId: accountAId,
              paymentSource: "company_account",
              paymentMethod: "cash",
              amount: "300.00",
              paymentDate: "2026-03-10",
            },
          },
        );
        assert.equal(payRejected.status, 409);
      },
    );

    await t.test(
      "6. Audit log integrity (actor attribution, no failed-auth leaks, append-only) & RLS policy verification",
      async () => {
        // Verify opening stock records exact actorUserId from server token
        const openRes = await apiRequest(
          apiBaseUrl,
          `/api/v1/businesses/${businessAId}/inventory-items/${itemAId}/opening-stock`,
          {
            method: "POST",
            token: abdisa.accessToken,
            headers: { "Idempotency-Key": `audit-open-${runId}` },
            body: { quantity: "25.000", unitCost: "80.00" },
          },
        );
        assert.equal(openRes.status, 201);

        const [auditRow] = await sql`
          SELECT id, actor_user_id, action, entity_type, entity_id
          FROM public.audit_logs
          WHERE business_id = ${businessAId}
            AND entity_id = ${openRes.json.movement.id}
            AND action = 'inventory.opening_stock_recorded'
        `;
        assert.ok(auditRow);
        assert.equal(auditRow.actor_user_id, abdisa.user.id);
        assert.equal(auditRow.entity_type, "inventory_stock_movement");

        // Verify outsider/suspended staff have NO mutation audit rows for rejected attempts
        const outsiderAudits = await sql`
          SELECT action
          FROM public.audit_logs
          WHERE business_id = ${businessAId}
            AND actor_user_id = ${outsider.user.id}
            AND action IN (
              'inventory.opening_stock_recorded',
              'procurement.inventory_item_updated'
            )
        `;
        assert.equal(outsiderAudits.length, 0);

        // Verify audit_logs append-only trigger blocks UPDATE and DELETE
        await assert.rejects(
          sql`
            UPDATE public.audit_logs
               SET action = 'tampered'
             WHERE id = ${auditRow.id}
          `,
          /append-only/i,
        );
        await assert.rejects(
          sql`
            DELETE FROM public.audit_logs
             WHERE id = ${auditRow.id}
          `,
          /append-only/i,
        );

        // Verify RLS is enabled on critical tables
        const rlsTables = await sql`
          SELECT tablename, rowsecurity
          FROM pg_tables
          WHERE schemaname = 'public'
            AND tablename IN (
              'profiles',
              'businesses',
              'business_members',
              'audit_logs',
              'expenses',
              'financial_accounts',
              'journal_entries',
              'inventory_items',
              'inventory_stock_movements'
            )
        `;
        assert.equal(rlsTables.length, 9);
        for (const row of rlsTables) {
          assert.equal(row.rowsecurity, true, `RLS must be enabled on ${row.tablename}`);
        }

        // Verify authenticated role cannot read Business A rows (blocked by table grants or RLS)
        for (const table of ["businesses", "audit_logs", "expenses"]) {
          try {
            await sql.begin(async (tx) => {
              await tx`SET LOCAL ROLE authenticated`;
              await tx`SELECT set_config('request.jwt.claims', ${JSON.stringify({ sub: b1.user.id, role: "authenticated" })}, true)`;
              await tx`SELECT set_config('request.jwt.claim.sub', ${b1.user.id}, true)`;
              const rows =
                table === "businesses"
                  ? await tx`SELECT id FROM public.businesses WHERE id = ${businessAId}`
                  : table === "audit_logs"
                    ? await tx`SELECT id FROM public.audit_logs WHERE business_id = ${businessAId}`
                    : await tx`SELECT id FROM public.expenses WHERE business_id = ${businessAId}`;
              assert.equal(rows.length, 0, `RLS must hide Business A ${table} from b1`);
            });
          } catch (err) {
            assert.equal(
              err.code,
              "42501",
              `Expected 0 rows or permission denied (42501) on ${table}, got ${err.message}`,
            );
          }
        }
      },
    );
  } finally {
    await goTrue.close();
    await sql.end({ timeout: 5 });
  }
});
