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
  const [w, f = ""] = String(val).split(".");
  return BigInt(w) * 1000n + BigInt(f.padEnd(3, "0").slice(0, 3));
}

test("Phase H: inventory items, stock movements via goods receipts, valuation, concurrency, and immutability", async (t) => {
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
    const ctx = await setupStandardTestWorkspaces(sql, apiBaseUrl, "phase-h");
    const {
      runId,
      businessAId,
      businessBId,
      foundersA: { kenenisa, abdurahman, abdisa },
      outsider,
      foundersB: { b1 },
    } = ctx;

    const [inventoryCoa] = await sql`
      SELECT id FROM public.chart_of_accounts
      WHERE business_id = ${businessAId} AND system_key = 'inventory'
      LIMIT 1
    `;
    assert.ok(inventoryCoa);

    let peanutsItem;
    let jarsItem;

    await t.test("1. Inventory item creation, retrieval, validation, business-scoped SKU uniqueness, and security", async () => {
      const r1 = await apiRequest(
        apiBaseUrl,
        `/api/v1/businesses/${businessAId}/inventory-items`,
        {
          method: "POST",
          token: kenenisa.accessToken,
          body: {
            itemCode: `SKU-PNT-${runId}`,
            name: `Roasted Peanuts ${runId}`,
            category: "peanuts",
            baseUnit: "kg",
          },
        },
      );
      assert.equal(r1.status, 201, `Create item 1 failed: ${r1.text}`);
      peanutsItem = r1.json.item;
      assert.equal(peanutsItem.businessId, businessAId);
      assert.equal(peanutsItem.isStockTracked, true);
      assert.equal(peanutsItem.isActive, true);

      const r2 = await apiRequest(
        apiBaseUrl,
        `/api/v1/businesses/${businessAId}/inventory-items`,
        {
          method: "POST",
          token: abdurahman.accessToken,
          body: {
            itemCode: `SKU-JAR-${runId}`,
            name: `500g Glass Jar ${runId}`,
            category: "jars_and_lids",
            baseUnit: "pcs",
          },
        },
      );
      assert.equal(r2.status, 201);
      jarsItem = r2.json.item;

      // Same SKU allowed in Business B (business-scoped uniqueness)
      const bizBSameSku = await apiRequest(
        apiBaseUrl,
        `/api/v1/businesses/${businessBId}/inventory-items`,
        {
          method: "POST",
          token: b1.accessToken,
          body: {
            itemCode: `SKU-PNT-${runId}`,
            name: `BizB Peanuts ${runId}`,
            category: "peanuts",
            baseUnit: "kg",
          },
        },
      );
      assert.equal(bizBSameSku.status, 201);

      // Invalid category / missing fields / malformed businessId rejected (400)
      const badCat = await apiRequest(
        apiBaseUrl,
        `/api/v1/businesses/${businessAId}/inventory-items`,
        {
          method: "POST",
          token: kenenisa.accessToken,
          body: {
            itemCode: `BAD-${runId}`,
            name: "Bad",
            category: "invalid_category",
            baseUnit: "kg",
          },
        },
      );
      assert.equal(badCat.status, 400);

      const badBiz = await apiRequest(
        apiBaseUrl,
        "/api/v1/businesses/not-a-uuid/inventory-items",
        { token: kenenisa.accessToken },
      );
      assert.equal(badBiz.status, 400);

      // Non-member and Business B founder rejected (403)
      for (const unauth of [outsider, b1]) {
        const g = await apiRequest(
          apiBaseUrl,
          `/api/v1/businesses/${businessAId}/inventory-items`,
          { token: unauth.accessToken },
        );
        assert.equal(g.status, 403);
      }

      const listRes = await apiRequest(
        apiBaseUrl,
        `/api/v1/businesses/${businessAId}/inventory-items`,
        { token: abdisa.accessToken },
      );
      assert.equal(listRes.status, 200);
      assert.ok(listRes.json.items.some((i) => i.id === peanutsItem.id));
      assert.ok(listRes.json.items.some((i) => i.id === jarsItem.id));
    });

    await t.test("2. Goods receipt stock movements, valuation reconciliation, idempotency, and concurrency", async () => {
      const supRes = await apiRequest(
        apiBaseUrl,
        `/api/v1/businesses/${businessAId}/suppliers`,
        {
          method: "POST",
          token: kenenisa.accessToken,
          body: { name: `Phase H Supplier ${runId}` },
        },
      );
      assert.equal(supRes.status, 201);
      const supplierId = supRes.json.supplier.id;

      // PO: 50.000 kg peanuts @ 120.00 (6,000.00) + 100.000 pcs jars @ 15.00 (1,500.00) = 7,500.00
      const poRes = await apiRequest(
        apiBaseUrl,
        `/api/v1/businesses/${businessAId}/purchase-orders`,
        {
          method: "POST",
          token: kenenisa.accessToken,
          headers: { "Idempotency-Key": `po-h-${runId}` },
          body: {
            supplierId,
            orderDate: "2026-12-16",
            items: [
              {
                category: "peanuts",
                inventoryItemId: peanutsItem.id,
                ledgerAccountId: inventoryCoa.id,
                description: "Peanuts",
                quantity: "50.000",
                unit: "kg",
                unitPrice: "120.00",
              },
              {
                category: "jars_and_lids",
                inventoryItemId: jarsItem.id,
                ledgerAccountId: inventoryCoa.id,
                description: "Jars",
                quantity: "100.000",
                unit: "pcs",
                unitPrice: "15.00",
              },
            ],
          },
        },
      );
      assert.equal(poRes.status, 201);
      const poId = poRes.json.purchaseOrder.id;
      const poPeanutItem = poRes.json.items.find((i) => i.inventoryItemId === peanutsItem.id);
      const poJarItem = poRes.json.items.find((i) => i.inventoryItemId === jarsItem.id);

      for (const f of [kenenisa, abdurahman, abdisa]) {
        const a = await apiRequest(
          apiBaseUrl,
          `/api/v1/businesses/${businessAId}/purchase-orders/${poId}/approvals`,
          { method: "POST", token: f.accessToken, body: { decision: "approved" } },
        );
        assert.equal(a.status, 200);
      }

      // Partial receipt: 20.000 kg + 40.000 pcs
      const rec1Key = `rec-h1-${runId}`;
      const rec1 = await apiRequest(
        apiBaseUrl,
        `/api/v1/businesses/${businessAId}/purchase-orders/${poId}/receipts`,
        {
          method: "POST",
          token: kenenisa.accessToken,
          headers: { "Idempotency-Key": rec1Key },
          body: {
            receiptDate: "2026-12-16",
            items: [
              { purchaseOrderItemId: poPeanutItem.id, quantityReceived: "20.000" },
              { purchaseOrderItemId: poJarItem.id, quantityReceived: "40.000" },
            ],
          },
        },
      );
      assert.equal(rec1.status, 201);

      // Idempotent replay does NOT duplicate stock movements
      const rec1Replay = await apiRequest(
        apiBaseUrl,
        `/api/v1/businesses/${businessAId}/purchase-orders/${poId}/receipts`,
        {
          method: "POST",
          token: kenenisa.accessToken,
          headers: { "Idempotency-Key": rec1Key },
          body: {
            receiptDate: "2026-12-16",
            items: [
              { purchaseOrderItemId: poPeanutItem.id, quantityReceived: "20.000" },
              { purchaseOrderItemId: poJarItem.id, quantityReceived: "40.000" },
            ],
          },
        },
      );
      assert.equal(rec1Replay.status, 200);
      assert.equal(rec1Replay.json.idempotent, true);

      // Over-receipt fails cleanly and creates zero partial movements
      const overRec = await apiRequest(
        apiBaseUrl,
        `/api/v1/businesses/${businessAId}/purchase-orders/${poId}/receipts`,
        {
          method: "POST",
          token: kenenisa.accessToken,
          headers: { "Idempotency-Key": `rec-h-over-${runId}` },
          body: {
            receiptDate: "2026-12-16",
            items: [
              { purchaseOrderItemId: poPeanutItem.id, quantityReceived: "30.001" },
            ],
          },
        },
      );
      assert.equal(overRec.status, 409);

      // Concurrent receipts for remaining 30.000 kg + 60.000 pcs -> only 1 succeeds
      const [c1, c2] = await Promise.all([
        apiRequest(
          apiBaseUrl,
          `/api/v1/businesses/${businessAId}/purchase-orders/${poId}/receipts`,
          {
            method: "POST",
            token: kenenisa.accessToken,
            headers: { "Idempotency-Key": `rec-h-race-1-${runId}` },
            body: {
              receiptDate: "2026-12-16",
              items: [
                { purchaseOrderItemId: poPeanutItem.id, quantityReceived: "30.000" },
                { purchaseOrderItemId: poJarItem.id, quantityReceived: "60.000" },
              ],
            },
          },
        ),
        apiRequest(
          apiBaseUrl,
          `/api/v1/businesses/${businessAId}/purchase-orders/${poId}/receipts`,
          {
            method: "POST",
            token: abdurahman.accessToken,
            headers: { "Idempotency-Key": `rec-h-race-2-${runId}` },
            body: {
              receiptDate: "2026-12-16",
              items: [
                { purchaseOrderItemId: poPeanutItem.id, quantityReceived: "30.000" },
                { purchaseOrderItemId: poJarItem.id, quantityReceived: "60.000" },
              ],
            },
          },
        ),
      ]);
      assert.deepEqual([c1.status, c2.status].sort(), [201, 409]);

      // Verify persisted stock balances
      const movs = await sql`
        SELECT inventory_item_id, quantity_delta, unit, source_type
        FROM public.inventory_stock_movements
        WHERE business_id = ${businessAId}
      `;
      const peanutSum = movs
        .filter((m) => m.inventory_item_id === peanutsItem.id)
        .reduce((s, m) => s + toMilli(m.quantity_delta), 0n);
      const jarSum = movs
        .filter((m) => m.inventory_item_id === jarsItem.id)
        .reduce((s, m) => s + toMilli(m.quantity_delta), 0n);
      assert.equal(peanutSum, 50000n);
      assert.equal(jarSum, 100000n);

      // Reconcile inventory ledger valuation (7,500.00 ETB)
      const [invVal] = await sql`
        SELECT SUM(jel.debit_amount - jel.credit_amount) AS net_inv
        FROM public.journal_entry_lines jel
        JOIN public.journal_entries je ON je.id = jel.journal_entry_id
        WHERE je.business_id = ${businessAId}
          AND je.status = 'posted'
          AND jel.account_id = ${inventoryCoa.id}
      `;
      assert.equal(toCents(invVal.net_inv), 750000n);
    });

    await t.test("3. Database stock movement immutability and negative/arbitrary movement guards", async () => {
      // Negative or zero quantity_delta rejected
      await assert.rejects(
        () =>
          sql`
            INSERT INTO public.inventory_stock_movements (
              business_id, inventory_item_id, source_type, source_id, quantity_delta, unit, idempotency_key, created_by_user_id
            )
            VALUES (
              ${businessAId}, ${peanutsItem.id}, 'supplier_goods_receipt', ${crypto.randomUUID()}, '-5.000', 'kg', ${`neg-${runId}`}, ${kenenisa.user.id}
            )
          `,
        /check constraint|quantity_check|Stock receipt movement must match|Goods receipt stock movement must have positive quantity/i,
      );

      // Arbitrary source_id without matching receipt item rejected by trigger
      await assert.rejects(
        () =>
          sql`
            INSERT INTO public.inventory_stock_movements (
              business_id, inventory_item_id, source_type, source_id, quantity_delta, unit, idempotency_key, created_by_user_id
            )
            VALUES (
              ${businessAId}, ${peanutsItem.id}, 'supplier_goods_receipt', ${crypto.randomUUID()}, '5.000', 'kg', ${`arb-${runId}`}, ${kenenisa.user.id}
            )
          `,
        /Stock receipt movement must match an immutable goods receipt line/,
      );

      // Existing movement rows cannot be updated or deleted
      await assert.rejects(
        () =>
          sql`DELETE FROM public.inventory_stock_movements WHERE business_id = ${businessAId}`,
        /immutable/,
      );
    });
  } finally {
    await goTrue.close();
    await sql.end();
  }
});
