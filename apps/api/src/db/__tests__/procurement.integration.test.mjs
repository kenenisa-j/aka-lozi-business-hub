import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { after, test } from "node:test";
import postgres from "postgres";

const connectionString = process.env.AKA_LOZI_PG_TEST_URL;
const fixture = {
  businessId: process.env.AKA_LOZI_PG_TEST_BUSINESS_ID,
  otherBusinessId: process.env.AKA_LOZI_PG_TEST_OTHER_BUSINESS_ID,
  actorId: process.env.AKA_LOZI_PG_TEST_ACTOR_ID,
};
const uuidPattern =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const configured =
  typeof connectionString === "string" &&
  Object.values(fixture).every(
    (value) => typeof value === "string" && uuidPattern.test(value),
  );
let database;
let procurement;
let closeDbConnection;

if (connectionString) {
  let parsedUrl;
  try {
    parsedUrl = new URL(connectionString);
  } catch {
    throw new Error("AKA_LOZI_PG_TEST_URL must be a valid local PostgreSQL URL");
  }
  const databaseName = decodeURIComponent(parsedUrl.pathname.slice(1));
  if (
    parsedUrl.hostname !== "127.0.0.1" ||
    parsedUrl.port !== "5547" ||
    databaseName !== "aka_lozi_migration_test"
  ) {
    throw new Error(
      "Procurement integration tests only permit 127.0.0.1:5547/aka_lozi_migration_test",
    );
  }
  if (!configured) {
    throw new Error(
      "Procurement integration tests require the local business and actor fixture UUIDs",
    );
  }
  process.env.DATABASE_URL = connectionString;
  process.env.DATABASE_SSL = "disable";
  database = postgres(connectionString, {
    ssl: false,
    max: 6,
    connect_timeout: 5,
  });
  procurement = await import("../../lib/procurement/procurement.ts");
  ({ closeDbConnection } = await import("../index.ts"));
}

after(async () => {
  if (database) await database.end({ timeout: 2 });
  if (closeDbConnection) await closeDbConnection();
});

function actor(userId) {
  return { userId, requestId: randomUUID() };
}

function idempotencyKey(prefix) {
  return `${prefix}-${randomUUID()}`;
}

test(
  "procurement approvals, receipts, supplier invoices, payments and reversals are atomic and isolated in PostgreSQL",
  { skip: configured ? false : "Set local PostgreSQL integration fixtures to run" },
  async () => {
    const [founderRows, otherFounderRows, inventoryAccountRows, financialRows] =
      await Promise.all([
        database`
          SELECT user_id
          FROM public.business_members
          WHERE business_id = ${fixture.businessId}
            AND role = 'partner' AND status = 'active' AND ownership_shares = 1
          ORDER BY user_id
        `,
        database`
          SELECT user_id
          FROM public.business_members
          WHERE business_id = ${fixture.otherBusinessId}
            AND role = 'partner' AND status = 'active' AND ownership_shares = 1
          ORDER BY user_id
        `,
        database`
          SELECT id
          FROM public.chart_of_accounts
          WHERE business_id = ${fixture.businessId}
            AND system_key = 'inventory' AND is_active
        `,
        database`
          SELECT account.id
          FROM public.financial_accounts AS account
          JOIN public.chart_of_accounts AS ledger
            ON ledger.id = account.ledger_account_id
           AND ledger.business_id = account.business_id
          WHERE account.business_id = ${fixture.businessId}
            AND account.is_active AND account.currency = 'ETB'
            AND ledger.is_active AND ledger.account_type = 'asset'
          ORDER BY account.id
          LIMIT 1
        `,
      ]);
    const founders = founderRows.map((row) => row.user_id);
    assert.equal(founders.length, 3);
    assert.equal(otherFounderRows.length, 3);
    assert.ok(founders.includes(fixture.actorId));
    assert.ok(inventoryAccountRows.length > 0);
    assert.ok(financialRows.length > 0);

    const supplier = await procurement.createSupplier(actor(fixture.actorId), {
      businessId: fixture.businessId,
      name: `Procurement integration ${randomUUID()}`,
      registrationNumber: null,
      taxNumber: null,
      email: null,
      phone: null,
      notes: null,
    });
    const contact = await procurement.addSupplierContact(
      actor(fixture.actorId),
      {
        businessId: fixture.businessId,
        supplierId: supplier.id,
        fullName: "Procurement test contact",
        title: null,
        email: null,
        phone: null,
        isPrimary: true,
      },
    );
    assert.equal(contact.isPrimary, true);
    const address = await procurement.addSupplierAddress(actor(fixture.actorId), {
      businessId: fixture.businessId,
      supplierId: supplier.id,
      addressType: "billing",
      line1: "Test supplier address",
      line2: null,
      city: "Addis Ababa",
      region: null,
      postalCode: null,
      country: "Ethiopia",
      isPrimary: true,
    });
    assert.equal(address.addressType, "billing");
    const document = await procurement.addSupplierDocument(actor(fixture.actorId), {
      businessId: fixture.businessId,
      supplierId: supplier.id,
      documentType: "contract",
      fileName: "supplier-contract.pdf",
      storageKey: `${fixture.businessId}/suppliers/${supplier.id}/contract/supplier-contract.pdf`,
      contentType: "application/pdf",
      fileSizeBytes: 1200,
      sha256: "a".repeat(64),
    });
    assert.equal(document.supplierId, supplier.id);
    await assert.rejects(
      procurement.addSupplierDocument(actor(fixture.actorId), {
        businessId: fixture.businessId,
        supplierId: supplier.id,
        documentType: "contract",
        fileName: "outside.pdf",
        storageKey: `${fixture.otherBusinessId}/suppliers/${supplier.id}/outside.pdf`,
        contentType: "application/pdf",
        fileSizeBytes: 100,
      }),
      /storage key must be inside/i,
    );

    const item = await procurement.createInventoryItem(actor(fixture.actorId), {
      businessId: fixture.businessId,
      itemCode: `PEANUT-${randomUUID().slice(0, 8)}`,
      name: "Integration peanuts",
      category: "peanuts",
      baseUnit: "kg",
    });
    const orderKey = idempotencyKey("procurement-order");
    const orderInput = {
      businessId: fixture.businessId,
      supplierId: supplier.id,
      orderDate: "2026-03-15",
      expectedDate: "2026-03-20",
      notes: "Partial receipt integration",
      items: [
        {
          category: "peanuts",
          inventoryItemId: item.id,
          ledgerAccountId: inventoryAccountRows[0].id,
          description: "Peanuts",
          quantity: "10.000",
          unit: "kg",
          unitPrice: "100.00",
          discountAmount: "0.00",
          taxAmount: "0.00",
        },
      ],
      idempotencyKey: orderKey,
    };
    const order = await procurement.createPurchaseOrder(
      actor(fixture.actorId),
      orderInput,
    );
    assert.equal(order.purchaseOrder.status, "pending_approval");
    assert.equal(order.approvals.length, 3);
    assert.ok(
      order.approvals.some((approval) => approval.founderUserId === fixture.actorId),
      "The creator must be part of the approval snapshot",
    );
    const orderRetry = await procurement.createPurchaseOrder(
      actor(fixture.actorId),
      orderInput,
    );
    assert.equal(orderRetry.idempotent, true);
    assert.equal(orderRetry.purchaseOrder.id, order.purchaseOrder.id);

    await assert.rejects(
      procurement.createPurchaseOrder(actor(otherFounderRows[0].user_id), {
        ...orderInput,
        businessId: fixture.otherBusinessId,
        idempotencyKey: idempotencyKey("cross-business-order"),
      }),
      /supplier not found/i,
    );

    await procurement.decidePurchaseOrderApproval(actor(founders[0]), {
      businessId: fixture.businessId,
      purchaseOrderId: order.purchaseOrder.id,
      decision: "approved",
      comment: null,
    });
    await Promise.all(
      founders.slice(1).map((founderUserId) =>
        procurement.decidePurchaseOrderApproval(actor(founderUserId), {
          businessId: fixture.businessId,
          purchaseOrderId: order.purchaseOrder.id,
          decision: "approved",
          comment: null,
        }),
      ),
    );
    const approvedOrder = await procurement.getPurchaseOrder(
      actor(fixture.actorId),
      fixture.businessId,
      order.purchaseOrder.id,
    );
    assert.equal(approvedOrder.purchaseOrder.status, "approved");

    const cancellationOrder = await procurement.createPurchaseOrder(
      actor(fixture.actorId),
      { ...orderInput, idempotencyKey: idempotencyKey("cancellation-order") },
    );
    for (const founderUserId of founders) {
      await procurement.decidePurchaseOrderApproval(actor(founderUserId), {
        businessId: fixture.businessId,
        purchaseOrderId: cancellationOrder.purchaseOrder.id,
        decision: "approved",
        comment: null,
      });
    }
    const cancellation = await procurement.requestPurchaseOrderCancellation(
      actor(fixture.actorId),
      {
        businessId: fixture.businessId,
        purchaseOrderId: cancellationOrder.purchaseOrder.id,
        reason: "Integration cancellation approval",
        idempotencyKey: idempotencyKey("purchase-order-cancellation"),
      },
    );
    assert.equal(cancellation.approvals.length, 3);
    for (const [index, founderUserId] of founders.entries()) {
      const decision = await procurement.decidePurchaseOrderCancellation(
        actor(founderUserId),
        {
          businessId: fixture.businessId,
          cancellationId: cancellation.cancellation.id,
          decision: "approved",
          comment: null,
        },
      );
      assert.equal(
        decision.cancellation.status,
        index === founders.length - 1 ? "approved" : "pending_approval",
      );
    }
    const cancelledOrder = await procurement.getPurchaseOrder(
      actor(fixture.actorId),
      fixture.businessId,
      cancellationOrder.purchaseOrder.id,
    );
    assert.equal(cancelledOrder.purchaseOrder.status, "cancelled");
    await assert.rejects(
      procurement.createSupplierGoodsReceipt(actor(fixture.actorId), {
        businessId: fixture.businessId,
        purchaseOrderId: cancellationOrder.purchaseOrder.id,
        receiptDate: "2026-03-16",
        items: [
          {
            purchaseOrderItemId: cancellationOrder.items[0].id,
            quantityReceived: "1.000",
          },
        ],
        idempotencyKey: idempotencyKey("cancelled-order-receipt"),
      }),
      /approved purchase order/i,
    );

    const itemId = order.items[0].id;
    const firstReceiptKey = idempotencyKey("procurement-receipt");
    const firstReceipt = await procurement.createSupplierGoodsReceipt(
      actor(fixture.actorId),
      {
        businessId: fixture.businessId,
        purchaseOrderId: order.purchaseOrder.id,
        receiptDate: "2026-03-16",
        items: [{ purchaseOrderItemId: itemId, quantityReceived: "4.000" }],
        idempotencyKey: firstReceiptKey,
      },
    );
    const receiptRetry = await procurement.createSupplierGoodsReceipt(
      actor(fixture.actorId),
      {
        businessId: fixture.businessId,
        purchaseOrderId: order.purchaseOrder.id,
        receiptDate: "2026-03-16",
        items: [{ purchaseOrderItemId: itemId, quantityReceived: "4.000" }],
        idempotencyKey: firstReceiptKey,
      },
    );
    assert.equal(receiptRetry.idempotent, true);
    await assert.rejects(
      procurement.createSupplierGoodsReceipt(actor(fixture.actorId), {
        businessId: fixture.businessId,
        purchaseOrderId: order.purchaseOrder.id,
        receiptDate: "2026-03-17",
        items: [{ purchaseOrderItemId: itemId, quantityReceived: "6.001" }],
        idempotencyKey: idempotencyKey("over-receipt"),
      }),
      /outstanding purchase order quantity/i,
    );
    const [movementCountBeforeSecondReceipt] = await database`
      SELECT COUNT(*)::int AS count
      FROM public.inventory_stock_movements
      WHERE business_id = ${fixture.businessId}
        AND inventory_item_id = ${item.id}
        AND source_type = 'supplier_goods_receipt'
    `;

    const secondReceipt = await procurement.createSupplierGoodsReceipt(
      actor(fixture.actorId),
      {
        businessId: fixture.businessId,
        purchaseOrderId: order.purchaseOrder.id,
        receiptDate: "2026-03-18",
        items: [{ purchaseOrderItemId: itemId, quantityReceived: "6.000" }],
        idempotencyKey: idempotencyKey("procurement-receipt"),
      },
    );
    assert.equal(secondReceipt.receipt.purchaseOrderId, order.purchaseOrder.id);
    const [movementTotals] = await database`
      SELECT
        SUM(quantity_delta)::text AS quantity,
        COUNT(*)::int AS count
      FROM public.inventory_stock_movements
      WHERE business_id = ${fixture.businessId}
        AND inventory_item_id = ${item.id}
        AND source_type = 'supplier_goods_receipt'
        AND source_id IN (
          SELECT receipt_item.id
          FROM public.supplier_goods_receipt_items AS receipt_item
          JOIN public.supplier_goods_receipts AS receipt
            ON receipt.id = receipt_item.receipt_id
           AND receipt.business_id = receipt_item.business_id
          WHERE receipt.business_id = ${fixture.businessId}
            AND receipt.purchase_order_id = ${order.purchaseOrder.id}
        )
    `;
    assert.equal(movementTotals.quantity, "10.000");
    assert.equal(movementTotals.count, 2);
    assert.ok(movementCountBeforeSecondReceipt.count >= 1);

    const invoiceOne = await procurement.createSupplierInvoice(
      actor(fixture.actorId),
      {
        businessId: fixture.businessId,
        supplierId: supplier.id,
        purchaseOrderId: order.purchaseOrder.id,
        invoiceNumber: `INV-${randomUUID()}`,
        invoiceDate: "2026-03-18",
        dueDate: "2026-04-18",
        lines: [
          {
            goodsReceiptItemId: firstReceipt.items[0].id,
            quantity: "4.000",
            unitPrice: "100.00",
            discountAmount: "0.00",
            taxAmount: "0.00",
          },
        ],
        idempotencyKey: idempotencyKey("supplier-invoice"),
      },
    );
    const invoiceTwo = await procurement.createSupplierInvoice(
      actor(fixture.actorId),
      {
        businessId: fixture.businessId,
        supplierId: supplier.id,
        purchaseOrderId: order.purchaseOrder.id,
        invoiceNumber: `INV-${randomUUID()}`,
        invoiceDate: "2026-03-19",
        dueDate: null,
        lines: [
          {
            goodsReceiptItemId: secondReceipt.items[0].id,
            quantity: "6.000",
            unitPrice: "105.00",
            discountAmount: "0.00",
            taxAmount: "0.00",
          },
        ],
        idempotencyKey: idempotencyKey("supplier-invoice"),
      },
    );
    assert.equal(invoiceOne.invoice.totalAmount, "400.00");
    assert.equal(invoiceTwo.invoice.totalAmount, "630.00");

    const paymentInput = {
      businessId: fixture.businessId,
      supplierId: supplier.id,
      financialAccountId: financialRows[0].id,
      paymentDate: "2026-03-20",
      paymentMethod: "bank_transfer",
      amount: "200.00",
      externalReference: null,
      notes: null,
      allocations: [{ invoiceId: invoiceOne.invoice.id, amount: "200.00" }],
      idempotencyKey: idempotencyKey("supplier-payment"),
    };
    const [paymentFirst, paymentRetry] = await Promise.all([
      procurement.createSupplierPayment(actor(fixture.actorId), paymentInput),
      procurement.createSupplierPayment(actor(fixture.actorId), paymentInput),
    ]);
    const payment = paymentFirst.idempotent ? paymentRetry : paymentFirst;
    assert.equal(payment.payment.status, "completed");
    assert.ok(paymentFirst.idempotent || paymentRetry.idempotent);
    assert.equal(payment.payment.amount, "200.00");

    const balanceAfterPayment = await procurement.getSupplierOutstandingBalance(
      actor(fixture.actorId),
      fixture.businessId,
      supplier.id,
    );
    assert.equal(balanceAfterPayment.outstandingAmount, "830.00");
    const reversalKey = idempotencyKey("supplier-payment-reversal");
    const reversalInput = {
      businessId: fixture.businessId,
      paymentId: payment.payment.id,
      reason: "Integration reversal",
      idempotencyKey: reversalKey,
    };
    const reversal = await procurement.reverseSupplierPayment(
      actor(fixture.actorId),
      reversalInput,
    );
    assert.equal(reversal.idempotent, false);
    const reversalRetry = await procurement.reverseSupplierPayment(
      actor(fixture.actorId),
      reversalInput,
    );
    assert.equal(reversalRetry.idempotent, true);
    const balanceAfterReversal = await procurement.getSupplierOutstandingBalance(
      actor(fixture.actorId),
      fixture.businessId,
      supplier.id,
    );
    assert.equal(balanceAfterReversal.outstandingAmount, "1030.00");

    const [journalBalances] = await database`
      SELECT
        COUNT(*)::int AS entry_count,
        COUNT(*) FILTER (
          WHERE totals.debits <> totals.credits
        )::int AS unbalanced_count
      FROM (
        SELECT entry.id,
               SUM(line.debit_amount) AS debits,
               SUM(line.credit_amount) AS credits
        FROM public.journal_entries AS entry
        JOIN public.journal_entry_lines AS line
          ON line.business_id = entry.business_id
         AND line.journal_entry_id = entry.id
        WHERE entry.business_id = ${fixture.businessId}
          AND entry.source_type IN (
            'supplier_goods_receipt',
            'supplier_invoice',
            'supplier_payment',
            'journal_entry_reversal'
          )
          AND (
            entry.source_id IN (
              SELECT id FROM public.supplier_goods_receipts
              WHERE business_id = ${fixture.businessId}
                AND purchase_order_id = ${order.purchaseOrder.id}
            )
            OR entry.source_id IN (
              SELECT id FROM public.supplier_invoices
              WHERE business_id = ${fixture.businessId}
                AND purchase_order_id = ${order.purchaseOrder.id}
            )
            OR entry.source_id IN (
              SELECT payment.id
              FROM public.supplier_payments AS payment
              JOIN public.supplier_payment_allocations AS allocation
                ON allocation.payment_id = payment.id
               AND allocation.business_id = payment.business_id
              JOIN public.supplier_invoices AS invoice
                ON invoice.id = allocation.invoice_id
               AND invoice.business_id = allocation.business_id
              WHERE payment.business_id = ${fixture.businessId}
                AND invoice.purchase_order_id = ${order.purchaseOrder.id}
            )
            OR entry.id = ${reversal.journalEntry.id}
          )
        GROUP BY entry.id
      ) AS totals;
    `;
    assert.ok(journalBalances.entry_count >= 5);
    assert.equal(journalBalances.unbalanced_count, 0);
    const [auditAtomicity] = await database`
      SELECT COUNT(*)::int AS count
      FROM public.audit_logs
      WHERE business_id = ${fixture.businessId}
        AND entity_id = ${firstReceipt.receipt.id}
        AND action = 'procurement.goods_received'
    `;
    assert.equal(auditAtomicity.count, 1);
    const history = await procurement.getSupplierTransactionHistory(
      actor(fixture.actorId),
      fixture.businessId,
      supplier.id,
    );
    assert.equal(history.purchaseOrders.length, 2);
    assert.equal(history.goodsReceipts.length, 2);
    assert.equal(history.invoices.length, 2);
    assert.equal(history.payments.length, 1);
  },
);
