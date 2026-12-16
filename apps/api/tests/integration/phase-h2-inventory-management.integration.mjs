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

function toMilli(val) {
  const raw = String(val);
  const neg = raw.startsWith("-");
  const abs = neg ? raw.slice(1) : raw;
  const [w, f = ""] = abs.split(".");
  const res = BigInt(w) * 1000n + BigInt(f.padEnd(3, "0").slice(0, 3));
  return neg ? -res : res;
}

test("Phase H2: complete inventory management, opening stock, adjustments, consumption, pagination, concurrency, and accounting", async (t) => {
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
    const ctx = await setupStandardTestWorkspaces(sql, apiBaseUrl, "phase-h2");
    const {
      runId,
      businessAId,
      businessBId,
      foundersA: { kenenisa, abdurahman, abdisa },
      outsider,
      foundersB: { b1 },
    } = ctx;

    // Seed two inventory items in Business A
    const sku1 = `H2-PNT-${runId.slice(0, 6).toUpperCase()}`;
    const sku2 = `H2-JAR-${runId.slice(0, 6).toUpperCase()}`;

    const createRes1 = await apiRequest(
      apiBaseUrl,
      `/api/v1/businesses/${businessAId}/inventory-items`,
      {
        method: "POST",
        token: kenenisa.accessToken,
        body: {
          itemCode: sku1,
          name: "Raw Peanuts Grade A",
          category: "peanuts",
          baseUnit: "kg",
        },
      },
    );
    assert.equal(createRes1.status, 201);
    const item1 = createRes1.json.item;

    const createRes2 = await apiRequest(
      apiBaseUrl,
      `/api/v1/businesses/${businessAId}/inventory-items`,
      {
        method: "POST",
        token: abdurahman.accessToken,
        body: {
          itemCode: sku2,
          name: "Glass Jars 500g",
          category: "jars_and_lids",
          baseUnit: "pcs",
        },
      },
    );
    assert.equal(createRes2.status, 201);
    const item2 = createRes2.json.item;

    await t.test(
      "1. Individual item retrieval, editing, SKU uniqueness, deactivation, and security",
      async () => {
        // GET item details
        const getRes = await apiRequest(
          apiBaseUrl,
          `/api/v1/businesses/${businessAId}/inventory-items/${item1.id}`,
          { token: abdisa.accessToken },
        );
        assert.equal(getRes.status, 200);
        assert.equal(getRes.json.item.id, item1.id);
        assert.equal(getRes.json.item.currentBalance, "0.000");
        assert.equal(getRes.json.item.totalValuedCost, "0.00");
        assert.equal(getRes.json.item.movementCount, 0);

        // PATCH item details (including baseUnit before any movement)
        const patchRes = await apiRequest(
          apiBaseUrl,
          `/api/v1/businesses/${businessAId}/inventory-items/${item1.id}`,
          {
            method: "PATCH",
            token: abdurahman.accessToken,
            body: {
              name: "Raw Peanuts Grade A+",
              description: "Shelled Ethiopian peanuts for butter production",
              baseUnit: "kilogram",
            },
          },
        );
        assert.equal(patchRes.status, 200);
        assert.equal(patchRes.json.item.name, "Raw Peanuts Grade A+");
        assert.equal(
          patchRes.json.item.description,
          "Shelled Ethiopian peanuts for butter production",
        );
        assert.equal(patchRes.json.item.baseUnit, "kilogram");

        // Restore baseUnit to kg before movements
        const restoreUnit = await apiRequest(
          apiBaseUrl,
          `/api/v1/businesses/${businessAId}/inventory-items/${item1.id}`,
          {
            method: "PATCH",
            token: kenenisa.accessToken,
            body: { baseUnit: "kg" },
          },
        );
        assert.equal(restoreUnit.status, 200);

        // Duplicate SKU rejected with 409
        const dupSku = await apiRequest(
          apiBaseUrl,
          `/api/v1/businesses/${businessAId}/inventory-items/${item1.id}`,
          {
            method: "PATCH",
            token: kenenisa.accessToken,
            body: { itemCode: sku2 },
          },
        );
        assert.equal(dupSku.status, 409);

        // Deactivate item2 and confirm movements are rejected while inactive
        const deactivate = await apiRequest(
          apiBaseUrl,
          `/api/v1/businesses/${businessAId}/inventory-items/${item2.id}`,
          {
            method: "PATCH",
            token: abdisa.accessToken,
            body: { isActive: false },
          },
        );
        assert.equal(deactivate.status, 200);
        assert.equal(deactivate.json.item.isActive, false);

        const inactiveOpen = await apiRequest(
          apiBaseUrl,
          `/api/v1/businesses/${businessAId}/inventory-items/${item2.id}/opening-stock`,
          {
            method: "POST",
            token: kenenisa.accessToken,
            headers: { "Idempotency-Key": `inactive-open-${runId}` },
            body: { quantity: "10.000", unitCost: "50.00" },
          },
        );
        assert.equal(inactiveOpen.status, 409);

        // Reactivate item2
        const reactivate = await apiRequest(
          apiBaseUrl,
          `/api/v1/businesses/${businessAId}/inventory-items/${item2.id}`,
          {
            method: "PATCH",
            token: kenenisa.accessToken,
            body: { isActive: true },
          },
        );
        assert.equal(reactivate.status, 200);
        assert.equal(reactivate.json.item.isActive, true);

        // Unauthenticated and cross-business access rejected
        const unauth = await apiRequest(
          apiBaseUrl,
          `/api/v1/businesses/${businessAId}/inventory-items/${item1.id}`,
        );
        assert.equal(unauth.status, 401);

        const crossBiz = await apiRequest(
          apiBaseUrl,
          `/api/v1/businesses/${businessAId}/inventory-items/${item1.id}`,
          { token: b1.accessToken },
        );
        assert.equal(crossBiz.status, 403);

        const outsiderGet = await apiRequest(
          apiBaseUrl,
          `/api/v1/businesses/${businessAId}/inventory-items/${item1.id}`,
          { token: outsider.accessToken },
        );
        assert.equal(outsiderGet.status, 403);
      },
    );

    await t.test(
      "2. Opening stock creation, idempotency, duplicate prevention, and Dr Inventory / Cr Equity accounting",
      async () => {
        // Zero/negative quantity rejected
        const zeroRes = await apiRequest(
          apiBaseUrl,
          `/api/v1/businesses/${businessAId}/inventory-items/${item1.id}/opening-stock`,
          {
            method: "POST",
            token: kenenisa.accessToken,
            headers: { "Idempotency-Key": `open-zero-${runId}` },
            body: { quantity: "0.000", unitCost: "100.00" },
          },
        );
        assert.ok([400, 409].includes(zeroRes.status));

        const openKey = `open-item1-${runId}`;
        const openRes = await apiRequest(
          apiBaseUrl,
          `/api/v1/businesses/${businessAId}/inventory-items/${item1.id}/opening-stock`,
          {
            method: "POST",
            token: kenenisa.accessToken,
            headers: { "Idempotency-Key": openKey },
            body: {
              quantity: "100.000",
              unitCost: "120.00",
              entryDate: "2026-03-01",
              reference: "OPEN-2026-001",
              reason: "Initial stock count",
            },
          },
        );
        assert.equal(openRes.status, 201);
        assert.equal(openRes.json.replayed, false);
        assert.equal(openRes.json.currentBalance, "100.000");
        assert.equal(openRes.json.totalValuedCost, "12000.00");
        assert.equal(openRes.json.movement.sourceType, "opening_stock");
        assert.equal(openRes.json.movement.movementType, "opening_stock");
        assert.equal(openRes.json.movement.balanceBefore, "0.000");
        assert.equal(openRes.json.movement.balanceAfter, "100.000");
        assert.ok(openRes.json.movement.journalEntryId);

        // Verify balanced journal entry: Dr 1200 / Cr 3100 for 12000.00 ETB
        const jeLines = await sql`
          SELECT coa.account_code, jel.debit_amount, jel.credit_amount
          FROM public.journal_entry_lines jel
          JOIN public.chart_of_accounts coa ON coa.id = jel.account_id
          WHERE jel.journal_entry_id = ${openRes.json.movement.journalEntryId}
            AND jel.business_id = ${businessAId}
          ORDER BY coa.account_code ASC
        `;
        assert.equal(jeLines.length, 2);
        assert.equal(jeLines[0].account_code, "1200");
        assert.equal(toCents(jeLines[0].debit_amount), 1200000n);
        assert.equal(toCents(jeLines[0].credit_amount), 0n);
        assert.equal(jeLines[1].account_code, "3100");
        assert.equal(toCents(jeLines[1].debit_amount), 0n);
        assert.equal(toCents(jeLines[1].credit_amount), 1200000n);

        // Idempotent replay
        const replayRes = await apiRequest(
          apiBaseUrl,
          `/api/v1/businesses/${businessAId}/inventory-items/${item1.id}/opening-stock`,
          {
            method: "POST",
            token: kenenisa.accessToken,
            headers: { "Idempotency-Key": openKey },
            body: {
              quantity: "100.000",
              unitCost: "120.00",
              entryDate: "2026-03-01",
              reference: "OPEN-2026-001",
              reason: "Initial stock count",
            },
          },
        );
        assert.equal(replayRes.status, 200);
        assert.equal(replayRes.json.replayed, true);
        assert.equal(replayRes.json.movement.id, openRes.json.movement.id);

        // Same key, different payload -> 409
        const mismatchRes = await apiRequest(
          apiBaseUrl,
          `/api/v1/businesses/${businessAId}/inventory-items/${item1.id}/opening-stock`,
          {
            method: "POST",
            token: kenenisa.accessToken,
            headers: { "Idempotency-Key": openKey },
            body: {
              quantity: "150.000",
              unitCost: "120.00",
            },
          },
        );
        assert.equal(mismatchRes.status, 409);

        // Duplicate opening stock with new key -> 409
        const dupOpen = await apiRequest(
          apiBaseUrl,
          `/api/v1/businesses/${businessAId}/inventory-items/${item1.id}/opening-stock`,
          {
            method: "POST",
            token: abdurahman.accessToken,
            headers: { "Idempotency-Key": `open-dup-${runId}` },
            body: { quantity: "20.000", unitCost: "100.00" },
          },
        );
        assert.equal(dupOpen.status, 409);

        // Cannot change baseUnit after movements exist
        const unitChangeAfterMove = await apiRequest(
          apiBaseUrl,
          `/api/v1/businesses/${businessAId}/inventory-items/${item1.id}`,
          {
            method: "PATCH",
            token: kenenisa.accessToken,
            body: { baseUnit: "g" },
          },
        );
        assert.equal(unitChangeAfterMove.status, 409);
      },
    );

    await t.test(
      "3. Manual stock adjustments (increase & decrease), reason validation, and negative stock prevention",
      async () => {
        // Missing reason rejected
        const missingReason = await apiRequest(
          apiBaseUrl,
          `/api/v1/businesses/${businessAId}/inventory-items/${item1.id}/adjustments`,
          {
            method: "POST",
            token: abdurahman.accessToken,
            headers: { "Idempotency-Key": `adj-noreason-${runId}` },
            body: {
              direction: "increase",
              quantity: "5.000",
              reason: "   ",
            },
          },
        );
        assert.equal(missingReason.status, 400);

        // Increase +25.500 kg @ 120.00 ETB = 3060.00 ETB
        const incRes = await apiRequest(
          apiBaseUrl,
          `/api/v1/businesses/${businessAId}/inventory-items/${item1.id}/adjustments`,
          {
            method: "POST",
            token: abdurahman.accessToken,
            headers: { "Idempotency-Key": `adj-inc-${runId}` },
            body: {
              direction: "increase",
              quantity: "25.500",
              unitCost: "120.00",
              reason: "Physical count surplus",
              reference: "ADJ-001",
              entryDate: "2026-03-02",
            },
          },
        );
        assert.equal(incRes.status, 201);
        assert.equal(incRes.json.currentBalance, "125.500");
        assert.equal(incRes.json.totalValuedCost, "15060.00");
        assert.equal(incRes.json.movement.movementType, "adjustment_increase");
        assert.equal(incRes.json.movement.balanceBefore, "100.000");
        assert.equal(incRes.json.movement.balanceAfter, "125.500");

        // Decrease -10.250 kg @ 120.00 ETB = 1230.00 ETB
        const decRes = await apiRequest(
          apiBaseUrl,
          `/api/v1/businesses/${businessAId}/inventory-items/${item1.id}/adjustments`,
          {
            method: "POST",
            token: abdisa.accessToken,
            headers: { "Idempotency-Key": `adj-dec-${runId}` },
            body: {
              direction: "decrease",
              quantity: "10.250",
              unitCost: "120.00",
              reason: "Moisture shrinkage",
              reference: "ADJ-002",
              entryDate: "2026-03-03",
            },
          },
        );
        assert.equal(decRes.status, 201);
        assert.equal(decRes.json.currentBalance, "115.250");
        assert.equal(decRes.json.totalValuedCost, "13830.00");
        assert.equal(decRes.json.movement.movementType, "adjustment_decrease");
        assert.equal(decRes.json.movement.quantityDelta, "-10.250");

        // Negative balance adjustment rejected
        const negRes = await apiRequest(
          apiBaseUrl,
          `/api/v1/businesses/${businessAId}/inventory-items/${item1.id}/adjustments`,
          {
            method: "POST",
            token: kenenisa.accessToken,
            headers: { "Idempotency-Key": `adj-neg-${runId}` },
            body: {
              direction: "decrease",
              quantity: "500.000",
              reason: "Should fail",
            },
          },
        );
        assert.equal(negRes.status, 409);
      },
    );

    await t.test(
      "4. Stock consumption: operating expense accounting, raw_material_production physical-only, and insufficient stock rejection",
      async () => {
        // Consume 15.250 kg for damaged_or_spoiled @ 120.00 ETB = 1830.00 ETB -> Dr 5100 / Cr 1200
        const dmgRes = await apiRequest(
          apiBaseUrl,
          `/api/v1/businesses/${businessAId}/inventory-items/${item1.id}/consumptions`,
          {
            method: "POST",
            token: kenenisa.accessToken,
            headers: { "Idempotency-Key": `cons-dmg-${runId}` },
            body: {
              quantity: "15.250",
              purpose: "damaged_or_spoiled",
              unitCost: "120.00",
              reason: "Water damage in storeroom",
              reference: "CONS-001",
              entryDate: "2026-03-04",
            },
          },
        );
        assert.equal(dmgRes.status, 201);
        assert.equal(dmgRes.json.currentBalance, "100.000");
        assert.equal(dmgRes.json.accountingPosted, true);
        assert.ok(dmgRes.json.movement.journalEntryId);

        const jeLines = await sql`
          SELECT coa.account_code, jel.debit_amount, jel.credit_amount
          FROM public.journal_entry_lines jel
          JOIN public.chart_of_accounts coa ON coa.id = jel.account_id
          WHERE jel.journal_entry_id = ${dmgRes.json.movement.journalEntryId}
            AND jel.business_id = ${businessAId}
          ORDER BY coa.account_code ASC
        `;
        assert.equal(jeLines.length, 2);
        assert.equal(jeLines[0].account_code, "1200");
        assert.equal(toCents(jeLines[0].credit_amount), 183000n);
        assert.equal(jeLines[1].account_code, "5100");
        assert.equal(toCents(jeLines[1].debit_amount), 183000n);

        // Consume 20.000 kg for raw_material_production -> physical only (no WIP account yet)
        const prodRes = await apiRequest(
          apiBaseUrl,
          `/api/v1/businesses/${businessAId}/inventory-items/${item1.id}/consumptions`,
          {
            method: "POST",
            token: abdurahman.accessToken,
            headers: { "Idempotency-Key": `cons-prod-${runId}` },
            body: {
              quantity: "20.000",
              purpose: "raw_material_production",
              unitCost: "120.00",
              reason: "Batch PB-2026-03 roasting",
              reference: "BATCH-003",
            },
          },
        );
        assert.equal(prodRes.status, 201);
        assert.equal(prodRes.json.currentBalance, "80.000");
        assert.equal(prodRes.json.accountingPosted, false);
        assert.equal(prodRes.json.movement.journalEntryId, null);

        // Insufficient stock rejected
        const overConsume = await apiRequest(
          apiBaseUrl,
          `/api/v1/businesses/${businessAId}/inventory-items/${item1.id}/consumptions`,
          {
            method: "POST",
            token: abdisa.accessToken,
            headers: { "Idempotency-Key": `cons-over-${runId}` },
            body: {
              quantity: "80.001",
              purpose: "internal_use",
              reason: "Should fail",
            },
          },
        );
        assert.equal(overConsume.status, 409);
      },
    );

    await t.test(
      "5. Paginated stock movement history, concurrency protection, audit logs, and DB immutability",
      async () => {
        // Concurrent consumptions: two 50.000 kg requests when balance is 80.000 kg -> 1 succeeds, 1 fails with 409
        const [c1, c2] = await Promise.all([
          apiRequest(
            apiBaseUrl,
            `/api/v1/businesses/${businessAId}/inventory-items/${item1.id}/consumptions`,
            {
              method: "POST",
              token: kenenisa.accessToken,
              headers: { "Idempotency-Key": `cons-conc-1-${runId}` },
              body: {
                quantity: "50.000",
                purpose: "internal_use",
                reason: "Concurrent issue 1",
              },
            },
          ),
          apiRequest(
            apiBaseUrl,
            `/api/v1/businesses/${businessAId}/inventory-items/${item1.id}/consumptions`,
            {
              method: "POST",
              token: abdurahman.accessToken,
              headers: { "Idempotency-Key": `cons-conc-2-${runId}` },
              body: {
                quantity: "50.000",
                purpose: "internal_use",
                reason: "Concurrent issue 2",
              },
            },
          ),
        ]);
        const statuses = [c1.status, c2.status].sort();
        assert.deepEqual(statuses, [201, 409]);

        // Paginated stock movement history (total 6 movements: opening, inc, dec, dmg, prod, 1 concurrent)
        const page1 = await apiRequest(
          apiBaseUrl,
          `/api/v1/businesses/${businessAId}/inventory-items/${item1.id}/stock-movements?limit=3&offset=0`,
          { token: abdisa.accessToken },
        );
        assert.equal(page1.status, 200);
        assert.equal(page1.json.currentBalance, "30.000");
        assert.equal(page1.json.pagination.totalCount, 6);
        assert.equal(page1.json.movements.length, 3);

        const page2 = await apiRequest(
          apiBaseUrl,
          `/api/v1/businesses/${businessAId}/inventory-items/${item1.id}/stock-movements?limit=3&offset=3`,
          { token: abdisa.accessToken },
        );
        assert.equal(page2.status, 200);
        assert.equal(page2.json.movements.length, 3);

        // Sum of all movement deltas equals currentBalance (30.000)
        const allMoves = [...page1.json.movements, ...page2.json.movements];
        const summedMilli = allMoves.reduce(
          (acc, m) => acc + toMilli(m.quantityDelta),
          0n,
        );
        assert.equal(summedMilli, 30000n);

        // Verify audit logs exist for Phase H2 actions
        const audits = await sql`
          SELECT action, actor_user_id
          FROM public.audit_logs
          WHERE business_id = ${businessAId}
            AND action IN (
              'procurement.inventory_item_updated',
              'inventory.opening_stock_recorded',
              'inventory.stock_adjusted',
              'inventory.stock_consumed'
            )
        `;
        const actionSet = new Set(audits.map((a) => a.action));
        assert.ok(actionSet.has("procurement.inventory_item_updated"));
        assert.ok(actionSet.has("inventory.opening_stock_recorded"));
        assert.ok(actionSet.has("inventory.stock_adjusted"));
        assert.ok(actionSet.has("inventory.stock_consumed"));

        // Verify DB immutability on inventory_stock_movements
        const sampleMoveId = allMoves[0].id;
        await assert.rejects(
          sql`
            UPDATE public.inventory_stock_movements
               SET quantity_delta = '999.000'
             WHERE id = ${sampleMoveId}
          `,
          /immutable/i,
        );
        await assert.rejects(
          sql`
            DELETE FROM public.inventory_stock_movements
             WHERE id = ${sampleMoveId}
          `,
          /immutable/i,
        );
      },
    );
  } finally {
    await goTrue.close();
    await sql.end({ timeout: 5 });
  }
});
