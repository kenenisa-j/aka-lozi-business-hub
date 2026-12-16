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

test("Phase G: suppliers, purchase orders, 3-founder PO approval, goods receipts, inventory, and accounting boundaries", async (t) => {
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
    const ctx = await setupStandardTestWorkspaces(sql, apiBaseUrl, "phase-g");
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

    let supplierId;
    let inactiveSupplierId;
    let inventoryItemId;

    await t.test("1. Supplier management: creation, retrieval, validation, deactivation, and security", async () => {
      const sRes = await apiRequest(
        apiBaseUrl,
        `/api/v1/businesses/${businessAId}/suppliers`,
        {
          method: "POST",
          token: kenenisa.accessToken,
          body: {
            name: `Oromia Peanut Growers ${runId}`,
            registrationNumber: `REG-${runId}`,
            taxNumber: `TIN-${runId}`,
            email: `oromia-${runId}@supplier.test`,
            phone: "+251911223344",
            notes: "Primary raw peanut supplier",
          },
        },
      );
      assert.equal(sRes.status, 201, `Create supplier failed: ${sRes.text}`);
      supplierId = sRes.json.supplier.id;
      assert.equal(sRes.json.supplier.businessId, businessAId);
      assert.equal(sRes.json.supplier.status, "active");

      // Invalid email rejected (400)
      const badEmail = await apiRequest(
        apiBaseUrl,
        `/api/v1/businesses/${businessAId}/suppliers`,
        {
          method: "POST",
          token: kenenisa.accessToken,
          body: { name: "Bad Email Supplier", email: "not-an-email" },
        },
      );
      assert.equal(badEmail.status, 400);

      // List and get supplier details
      const listRes = await apiRequest(
        apiBaseUrl,
        `/api/v1/businesses/${businessAId}/suppliers`,
        { token: abdurahman.accessToken },
      );
      assert.equal(listRes.status, 200);
      assert.ok(listRes.json.suppliers.some((s) => s.id === supplierId));

      const detRes = await apiRequest(
        apiBaseUrl,
        `/api/v1/businesses/${businessAId}/suppliers/${supplierId}`,
        { token: abdisa.accessToken },
      );
      assert.equal(detRes.status, 200);
      assert.equal(detRes.json.supplier.id, supplierId);

      // Create and deactivate a second supplier
      const s2Res = await apiRequest(
        apiBaseUrl,
        `/api/v1/businesses/${businessAId}/suppliers`,
        {
          method: "POST",
          token: kenenisa.accessToken,
          body: { name: `Inactive Supplier ${runId}` },
        },
      );
      assert.equal(s2Res.status, 201);
      inactiveSupplierId = s2Res.json.supplier.id;

      const deactRes = await apiRequest(
        apiBaseUrl,
        `/api/v1/businesses/${businessAId}/suppliers/${inactiveSupplierId}`,
        {
          method: "PATCH",
          token: abdurahman.accessToken,
          body: { status: "inactive" },
        },
      );
      assert.equal(deactRes.status, 200);
      assert.equal(deactRes.json.supplier.status, "inactive");

      // Non-member and Business B founder rejected (403)
      for (const unauth of [outsider, b1]) {
        const r = await apiRequest(
          apiBaseUrl,
          `/api/v1/businesses/${businessAId}/suppliers`,
          { token: unauth.accessToken },
        );
        assert.equal(r.status, 403);
      }
    });

    await t.test("2. Inventory item creation and business isolation", async () => {
      const itemRes = await apiRequest(
        apiBaseUrl,
        `/api/v1/businesses/${businessAId}/inventory-items`,
        {
          method: "POST",
          token: kenenisa.accessToken,
          body: {
            itemCode: `RAW-PNT-${runId}`,
            name: `Raw Shelled Peanuts ${runId}`,
            category: "peanuts",
            baseUnit: "kg",
          },
        },
      );
      assert.equal(itemRes.status, 201, `Create inventory item failed: ${itemRes.text}`);
      inventoryItemId = itemRes.json.item.id;

      const listRes = await apiRequest(
        apiBaseUrl,
        `/api/v1/businesses/${businessAId}/inventory-items`,
        { token: abdurahman.accessToken },
      );
      assert.equal(listRes.status, 200);
      assert.ok(listRes.json.items.some((i) => i.id === inventoryItemId));
    });

    let poId;
    let poItemId;

    await t.test("3. Purchase order creation, validation, and 3-founder unanimous approval", async () => {
      // Inactive supplier rejected
      const inactivePo = await apiRequest(
        apiBaseUrl,
        `/api/v1/businesses/${businessAId}/purchase-orders`,
        {
          method: "POST",
          token: kenenisa.accessToken,
          headers: { "Idempotency-Key": `po-inact-${runId}` },
          body: {
            supplierId: inactiveSupplierId,
            orderDate: "2026-12-16",
            items: [
              {
                category: "peanuts",
                inventoryItemId,
                ledgerAccountId: inventoryCoa.id,
                description: "Should fail",
                quantity: "10.000",
                unit: "kg",
                unitPrice: "100.00",
              },
            ],
          },
        },
      );
      assert.equal(inactivePo.status, 409);

      // Valid PO: 100.000 kg * 120.00 ETB = 12,000.00 ETB
      const poKey = `po-create-${runId}`;
      const poRes = await apiRequest(
        apiBaseUrl,
        `/api/v1/businesses/${businessAId}/purchase-orders`,
        {
          method: "POST",
          token: kenenisa.accessToken,
          headers: { "Idempotency-Key": poKey },
          body: {
            supplierId,
            orderDate: "2026-12-16",
            expectedDate: "2026-12-20",
            notes: "December peanut batch",
            items: [
              {
                category: "peanuts",
                inventoryItemId,
                ledgerAccountId: inventoryCoa.id,
                description: "Grade A Shelled Peanuts",
                quantity: "100.000",
                unit: "kg",
                unitPrice: "120.00",
                discountAmount: "0.00",
                taxAmount: "0.00",
              },
            ],
          },
        },
      );
      assert.equal(poRes.status, 201, `Create PO failed: ${poRes.text}`);
      poId = poRes.json.purchaseOrder.id;
      poItemId = poRes.json.items[0].id;
      assert.equal(poRes.json.purchaseOrder.status, "pending_approval");
      assert.equal(poRes.json.purchaseOrder.totalAmount, "12000.00");

      // Idempotent replay returns 200
      const poReplay = await apiRequest(
        apiBaseUrl,
        `/api/v1/businesses/${businessAId}/purchase-orders`,
        {
          method: "POST",
          token: kenenisa.accessToken,
          headers: { "Idempotency-Key": poKey },
          body: {
            supplierId,
            orderDate: "2026-12-16",
            expectedDate: "2026-12-20",
            notes: "December peanut batch",
            items: [
              {
                category: "peanuts",
                inventoryItemId,
                ledgerAccountId: inventoryCoa.id,
                description: "Grade A Shelled Peanuts",
                quantity: "100.000",
                unit: "kg",
                unitPrice: "120.00",
                discountAmount: "0.00",
                taxAmount: "0.00",
              },
            ],
          },
        },
      );
      assert.equal(poReplay.status, 200);
      assert.equal(poReplay.json.idempotent, true);

      // Goods receipt before approval is rejected (409)
      const earlyReceipt = await apiRequest(
        apiBaseUrl,
        `/api/v1/businesses/${businessAId}/purchase-orders/${poId}/receipts`,
        {
          method: "POST",
          token: kenenisa.accessToken,
          headers: { "Idempotency-Key": `early-rec-${runId}` },
          body: {
            receiptDate: "2026-12-16",
            items: [{ purchaseOrderItemId: poItemId, quantityReceived: "10.000" }],
          },
        },
      );
      assert.equal(earlyReceipt.status, 409);

      // 3-founder unanimous approval
      const p1 = await apiRequest(
        apiBaseUrl,
        `/api/v1/businesses/${businessAId}/purchase-orders/${poId}/approvals`,
        { method: "POST", token: kenenisa.accessToken, body: { decision: "approved" } },
      );
      assert.equal(p1.status, 200);
      assert.equal(p1.json.purchaseOrder.status, "pending_approval");

      const p2 = await apiRequest(
        apiBaseUrl,
        `/api/v1/businesses/${businessAId}/purchase-orders/${poId}/approvals`,
        { method: "POST", token: abdurahman.accessToken, body: { decision: "approved" } },
      );
      assert.equal(p2.status, 200);
      assert.equal(p2.json.purchaseOrder.status, "pending_approval");

      const p3 = await apiRequest(
        apiBaseUrl,
        `/api/v1/businesses/${businessAId}/purchase-orders/${poId}/approvals`,
        { method: "POST", token: abdisa.accessToken, body: { decision: "approved" } },
      );
      assert.equal(p3.status, 200);
      assert.equal(p3.json.purchaseOrder.status, "approved");
    });

    await t.test("4. Partial & full goods receipts, inventory movements, concurrency, and accounting boundaries", async () => {
      // Partial receipt: 40.000 kg -> partially_received (4,800.00 ETB)
      const rec1Key = `rec-1-${runId}`;
      const rec1 = await apiRequest(
        apiBaseUrl,
        `/api/v1/businesses/${businessAId}/purchase-orders/${poId}/receipts`,
        {
          method: "POST",
          token: kenenisa.accessToken,
          headers: { "Idempotency-Key": rec1Key },
          body: {
            receiptDate: "2026-12-16",
            items: [{ purchaseOrderItemId: poItemId, quantityReceived: "40.000" }],
          },
        },
      );
      assert.equal(rec1.status, 201, `Receipt 1 failed: ${rec1.text}`);

      const poAfter1 = await apiRequest(
        apiBaseUrl,
        `/api/v1/businesses/${businessAId}/purchase-orders/${poId}`,
        { token: kenenisa.accessToken },
      );
      assert.equal(poAfter1.json.purchaseOrder.status, "partially_received");

      // Idempotent replay of receipt 1 does NOT double stock
      const rec1Replay = await apiRequest(
        apiBaseUrl,
        `/api/v1/businesses/${businessAId}/purchase-orders/${poId}/receipts`,
        {
          method: "POST",
          token: kenenisa.accessToken,
          headers: { "Idempotency-Key": rec1Key },
          body: {
            receiptDate: "2026-12-16",
            items: [{ purchaseOrderItemId: poItemId, quantityReceived: "40.000" }],
          },
        },
      );
      assert.equal(rec1Replay.status, 200);
      assert.equal(rec1Replay.json.idempotent, true);

      // Over-receipt (60.001 > 60.000 remaining) rejected (409)
      const overRec = await apiRequest(
        apiBaseUrl,
        `/api/v1/businesses/${businessAId}/purchase-orders/${poId}/receipts`,
        {
          method: "POST",
          token: kenenisa.accessToken,
          headers: { "Idempotency-Key": `rec-over-${runId}` },
          body: {
            receiptDate: "2026-12-16",
            items: [{ purchaseOrderItemId: poItemId, quantityReceived: "60.001" }],
          },
        },
      );
      assert.equal(overRec.status, 409);

      // Concurrent receipts each trying to receive remaining 60.000 kg -> only 1 succeeds
      const [cr1, cr2] = await Promise.all([
        apiRequest(
          apiBaseUrl,
          `/api/v1/businesses/${businessAId}/purchase-orders/${poId}/receipts`,
          {
            method: "POST",
            token: kenenisa.accessToken,
            headers: { "Idempotency-Key": `rec-race-1-${runId}` },
            body: {
              receiptDate: "2026-12-16",
              items: [{ purchaseOrderItemId: poItemId, quantityReceived: "60.000" }],
            },
          },
        ),
        apiRequest(
          apiBaseUrl,
          `/api/v1/businesses/${businessAId}/purchase-orders/${poId}/receipts`,
          {
            method: "POST",
            token: abdurahman.accessToken,
            headers: { "Idempotency-Key": `rec-race-2-${runId}` },
            body: {
              receiptDate: "2026-12-16",
              items: [{ purchaseOrderItemId: poItemId, quantityReceived: "60.000" }],
            },
          },
        ),
      ]);
      assert.deepEqual([cr1.status, cr2.status].sort(), [201, 409]);

      // Verify final PO status is `received`
      const poAfter2 = await apiRequest(
        apiBaseUrl,
        `/api/v1/businesses/${businessAId}/purchase-orders/${poId}`,
        { token: abdisa.accessToken },
      );
      assert.equal(poAfter2.json.purchaseOrder.status, "received");

      // Verify exact stock movement total = 100.000 kg
      const movements = await sql`
        SELECT quantity_delta, unit, source_type
        FROM public.inventory_stock_movements
        WHERE business_id = ${businessAId} AND inventory_item_id = ${inventoryItemId}
      `;
      const totalQty = movements.reduce((s, m) => s + toMilli(m.quantity_delta), 0n);
      assert.equal(totalQty, 100000n, `Expected 100.000 kg total stock, got ${totalQty}`);

      // Verify accounting boundary: Dr Inventory 12,000.00 / Cr GRNI (2060) 12,000.00,
      // and zero expense_payments / zero bank_accounts credit lines.
      const grniLines = await sql`
        SELECT coa.system_key,
               SUM(jel.debit_amount) AS dr,
               SUM(jel.credit_amount) AS cr
        FROM public.journal_entries je
        JOIN public.journal_entry_lines jel ON jel.journal_entry_id = je.id
        JOIN public.chart_of_accounts coa ON coa.id = jel.account_id
        WHERE je.business_id = ${businessAId}
          AND je.source_type = 'supplier_goods_receipt'
          AND je.status = 'posted'
        GROUP BY coa.system_key
      `;
      const byKey = new Map(grniLines.map((l) => [l.system_key, l]));
      assert.equal(toCents(byKey.get("inventory").dr), 1200000n);
      assert.equal(toCents(byKey.get("goods_received_not_invoiced").cr), 1200000n);
      assert.equal(byKey.has("bank_accounts"), false);

      const expPays = await sql`
        SELECT id FROM public.expense_payments WHERE business_id = ${businessAId}
      `;
      assert.equal(expPays.length, 0);
    });

    await t.test("5. Purchase order cancellation workflow and audit integrity", async () => {
      // Create a second PO, approve it, then cancel it unanimously
      const po2Res = await apiRequest(
        apiBaseUrl,
        `/api/v1/businesses/${businessAId}/purchase-orders`,
        {
          method: "POST",
          token: kenenisa.accessToken,
          headers: { "Idempotency-Key": `po2-create-${runId}` },
          body: {
            supplierId,
            orderDate: "2026-12-16",
            items: [
              {
                category: "peanuts",
                inventoryItemId,
                ledgerAccountId: inventoryCoa.id,
                description: "Batch to cancel",
                quantity: "10.000",
                unit: "kg",
                unitPrice: "100.00",
              },
            ],
          },
        },
      );
      assert.equal(po2Res.status, 201);
      const po2Id = po2Res.json.purchaseOrder.id;
      const po2ItemId = po2Res.json.items[0].id;

      for (const f of [kenenisa, abdurahman, abdisa]) {
        const a = await apiRequest(
          apiBaseUrl,
          `/api/v1/businesses/${businessAId}/purchase-orders/${po2Id}/approvals`,
          { method: "POST", token: f.accessToken, body: { decision: "approved" } },
        );
        assert.equal(a.status, 200);
      }

      const cancelReq = await apiRequest(
        apiBaseUrl,
        `/api/v1/businesses/${businessAId}/purchase-orders/${po2Id}/cancellations`,
        {
          method: "POST",
          token: kenenisa.accessToken,
          headers: { "Idempotency-Key": `po2-cancel-${runId}` },
          body: { reason: "Supplier delayed delivery" },
        },
      );
      assert.equal(cancelReq.status, 201);
      const cancelId = cancelReq.json.cancellation.id;

      for (const f of [kenenisa, abdurahman, abdisa]) {
        const ca = await apiRequest(
          apiBaseUrl,
          `/api/v1/businesses/${businessAId}/purchase-order-cancellations/${cancelId}/approvals`,
          { method: "POST", token: f.accessToken, body: { decision: "approved" } },
        );
        assert.equal(ca.status, 200);
      }

      const po2After = await apiRequest(
        apiBaseUrl,
        `/api/v1/businesses/${businessAId}/purchase-orders/${po2Id}`,
        { token: kenenisa.accessToken },
      );
      assert.equal(po2After.json.purchaseOrder.status, "cancelled");

      // Cancelled PO cannot receive goods
      const recCancelled = await apiRequest(
        apiBaseUrl,
        `/api/v1/businesses/${businessAId}/purchase-orders/${po2Id}/receipts`,
        {
          method: "POST",
          token: kenenisa.accessToken,
          headers: { "Idempotency-Key": `rec-cancel-${runId}` },
          body: {
            receiptDate: "2026-12-16",
            items: [{ purchaseOrderItemId: po2ItemId, quantityReceived: "1.000" }],
          },
        },
      );
      assert.equal(recCancelled.status, 409);

      // Verify procurement audit logs exist
      const audits = await sql`
        SELECT action FROM public.audit_logs WHERE business_id = ${businessAId}
      `;
      const actions = new Set(audits.map((a) => a.action));
      assert.ok(actions.has("procurement.supplier_created"));
      assert.ok(actions.has("procurement.inventory_item_created"));
      assert.ok(actions.has("procurement.purchase_order_created"));
      assert.ok(actions.has("procurement.goods_received"));
    });
  } finally {
    await goTrue.close();
    await sql.end();
  }
});
