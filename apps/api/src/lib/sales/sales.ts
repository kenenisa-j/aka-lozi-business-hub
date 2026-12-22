import { randomUUID } from "node:crypto";
import { and, asc, desc, eq, inArray, lt, sql } from "drizzle-orm";
import { db } from "@/db";
import {
  businesses,
  chartOfAccounts,
  inventoryItems,
  inventoryStockMovements,
  productPrices,
  saleLines,
  sales,
  sellableProducts,
} from "@/db/schema";
import {
  requireActiveMember,
  requireBusinessPermission,
  requireBusinessRole,
  writeAuditLog,
  type AuthenticatedContext,
} from "@/lib/auth/authorization";
import {
  postJournalEntryInTransaction,
  reverseJournalEntryInTransaction,
} from "@/lib/finance/ledger";
import { computeItemStockSummary } from "@/lib/procurement/inventory-management";
import {
  PAYMENT_ACCOUNT_CODE,
  addisDate,
  assertSoldAt,
  averageCostMinor,
  formatMilli,
  formatMinor,
  formatUnitCost4,
  normalizeSale,
  parseMoneyMinor,
  parseQuantityMilli,
  priceAt,
  saleRequestHash,
  type PaymentMethod,
} from "./sale-math";

type Transaction = Parameters<Parameters<typeof db.transaction>[0]>[0];

const FOUNDER_ROLES = ["partner"] as const;
const OPERATOR_ACCESS = { allowSalesOperator: true } as const;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export interface RecordSaleInput {
  businessId: string;
  clientSaleId: string;
  paymentMethod: PaymentMethod;
  soldAt: string;
  lines: Array<{ productId: string; quantity: string; unitPrice: string }>;
}

// ------------------------------------------------------------------ helpers

async function accountId(tx: Transaction, businessId: string, code: string): Promise<string> {
  const [row] = await tx
    .select({ id: chartOfAccounts.id, isActive: chartOfAccounts.isActive })
    .from(chartOfAccounts)
    .where(and(eq(chartOfAccounts.businessId, businessId), eq(chartOfAccounts.accountCode, code)));
  if (!row || !row.isActive) {
    throw new Error(`Conflict: the ledger account ${code} is not available`);
  }
  return row.id;
}

/**
 * Stock on hand and what it is worth, for working out cost.
 * Cost that was only filled in later (a sale that was waiting for a cost) is taken off the value,
 * because the movement itself can never be edited.
 */
export async function costBasis(tx: Transaction, businessId: string, itemId: string) {
  const summary = await computeItemStockSummary(tx, businessId, itemId);
  const late = await tx.execute(sql`
    SELECT COALESCE(SUM(ROUND(sl.quantity * sl.unit_cost, 2)), 0)::text AS total
      FROM sale_lines sl
      JOIN inventory_stock_movements m ON m.id = sl.inventory_movement_id
     WHERE sl.business_id = ${businessId}
       AND sl.inventory_item_id = ${itemId}
       AND sl.unit_cost IS NOT NULL
       AND m.total_cost IS NULL`);
  const lateRow = (late as unknown as Array<{ total: string }>)[0];
  const lateMinor = parseMoneyMinor(lateRow?.total ?? "0", "cost");
  const valuation = parseMoneyMinor(summary.totalValuedCost.replace(/^-/, "0"), "value") - lateMinor;
  return {
    balanceMilli: summary.balanceMilli,
    balanceText: summary.currentBalance,
    valuationMinor: valuation > 0n ? valuation : 0n,
  };
}

interface SaleRow {
  id: string;
  businessId: string;
  saleNumber: number;
  clientSaleId: string;
  operatorUserId: string;
  paymentMethod: string;
  totalAmount: string;
  status: string;
  soldAt: Date;
  recordedAt: Date;
  cogsStatus: string;
  cogsAmount: string | null;
  voidedAt: Date | null;
  voidReason: string | null;
}

function saleRef(n: number): string {
  return `S-${String(n).padStart(5, "0")}`;
}

function toView(row: SaleRow, lines: Array<typeof saleLines.$inferSelect>, founder: boolean) {
  return {
    id: row.id,
    saleRef: saleRef(row.saleNumber),
    clientSaleId: row.clientSaleId,
    operatorUserId: row.operatorUserId,
    paymentMethod: row.paymentMethod,
    totalAmount: row.totalAmount,
    status: row.status,
    soldAt: row.soldAt,
    recordedAt: row.recordedAt,
    voidedAt: row.voidedAt,
    voidReason: row.voidReason,
    lines: lines.map((l) => ({
      id: l.id,
      productId: l.productId,
      productName: l.productName,
      sizeLabel: l.sizeLabel,
      quantity: l.quantity,
      unitPrice: l.unitPrice,
      lineTotal: l.lineTotal,
    })),
    // cost details are founder-only
    ...(founder ? { cogsStatus: row.cogsStatus, cogsAmount: row.cogsAmount } : {}),
  };
}

async function loadSaleView(
  tx: Transaction | typeof db,
  businessId: string,
  saleId: string,
  founder: boolean,
) {
  const [row] = await tx
    .select()
    .from(sales)
    .where(and(eq(sales.id, saleId), eq(sales.businessId, businessId)));
  if (!row) return null;
  const lines = await tx
    .select()
    .from(saleLines)
    .where(and(eq(saleLines.saleId, saleId), eq(saleLines.businessId, businessId)))
    .orderBy(asc(saleLines.createdAt), asc(saleLines.id));
  return toView(row, lines, founder);
}

// --------------------------------------------------------------- record sale

/** Records a confirmed sale: stock, revenue and (when the cost is known) cost, all or nothing. */
export async function recordSale(actor: AuthenticatedContext, input: RecordSaleInput) {
  if (!UUID.test(input.businessId) || !UUID.test(input.clientSaleId)) {
    throw new Error("Conflict: the sale or business id is not valid");
  }
  const soldAt = new Date(input.soldAt);
  const normalized = normalizeSale({
    clientSaleId: input.clientSaleId,
    paymentMethod: input.paymentMethod,
    soldAt,
    lines: input.lines,
  });

  return db.transaction(async (tx) => {
    const membership = await requireBusinessPermission(
      actor,
      input.businessId,
      "sales.record",
      tx,
      OPERATOR_ACCESS,
    );
    if (membership.role !== "sales_operator") {
      throw new Error("Forbidden: only the sales team records sales");
    }

    // One sale at a time per business keeps stock and ledger changes in order.
    const [business] = await tx
      .select({ id: businesses.id })
      .from(businesses)
      .where(eq(businesses.id, input.businessId))
      .for("update");
    if (!business) throw new Error("Not found: business not found");

    const requestHash = saleRequestHash(
      actor.userId,
      input.paymentMethod,
      soldAt.toISOString(),
      normalized.lines,
    );

    const [existing] = await tx
      .select()
      .from(sales)
      .where(and(eq(sales.businessId, input.businessId), eq(sales.clientSaleId, input.clientSaleId)));
    if (existing) {
      if (existing.operatorUserId !== actor.userId || existing.requestHash !== requestHash) {
        throw new Error("Conflict: this sale number was already used for a different sale");
      }
      return {
        replayed: true,
        sale: await loadSaleView(tx, input.businessId, existing.id, false),
      };
    }

    assertSoldAt(soldAt);

    // Products and the price that applied when the sale was made.
    const products = await tx
      .select()
      .from(sellableProducts)
      .where(
        and(
          eq(sellableProducts.businessId, input.businessId),
          inArray(
            sellableProducts.id,
            normalized.lines.map((l) => l.productId),
          ),
        ),
      );
    const productById = new Map(products.map((p) => [p.id, p]));
    const priceRows = await tx
      .select()
      .from(productPrices)
      .where(
        and(
          eq(productPrices.businessId, input.businessId),
          inArray(
            productPrices.productId,
            normalized.lines.map((l) => l.productId),
          ),
        ),
      );

    const prepared = normalized.lines.map((line) => {
      const product = productById.get(line.productId);
      if (!product) throw new Error("Conflict: a product in this sale no longer exists");
      if (!product.isActive) {
        throw new Error(`Conflict: ${product.name} (${product.sizeLabel}) is no longer for sale`);
      }
      const effective = priceAt(
        priceRows.filter((p) => p.productId === product.id),
        soldAt,
      );
      if (!effective) throw new Error(`Conflict: ${product.name} has no price yet`);
      if (parseMoneyMinor(effective.price, "price") !== line.priceMinor) {
        throw new Error(
          `Conflict: the price of ${product.name} (${product.sizeLabel}) changed. It was ETB ${effective.price} when you sold it.`,
        );
      }
      return { ...line, product };
    });

    // Stock check with row locks, always in the same order to avoid deadlocks.
    const itemIds = [...new Set(prepared.map((p) => p.product.inventoryItemId))].sort();
    const locked = await tx
      .select()
      .from(inventoryItems)
      .where(and(eq(inventoryItems.businessId, input.businessId), inArray(inventoryItems.id, itemIds)))
      .orderBy(asc(inventoryItems.id))
      .for("update");
    if (locked.length !== itemIds.length) throw new Error("Not found: inventory item not found");
    if (locked.some((i) => !i.isActive)) {
      throw new Error("Conflict: a product in this sale is not available");
    }

    const costed: Array<{
      balanceBeforeMilli: bigint;
      cost: { totalMinor: bigint; unitCost4: bigint } | null;
    }> = [];
    for (const line of prepared) {
      const basis = await costBasis(tx, input.businessId, line.product.inventoryItemId);
      if (basis.balanceMilli < line.quantityMilli) {
        throw new Error(
          `Conflict: only ${formatMilli(basis.balanceMilli)} of ${line.product.name} (${line.product.sizeLabel}) in stock`,
        );
      }
      costed.push({
        balanceBeforeMilli: basis.balanceMilli,
        cost: averageCostMinor(basis.valuationMinor, basis.balanceMilli, line.quantityMilli),
      });
    }
    const allCosted = costed.every((c) => c.cost !== null);
    const cogsMinor = allCosted ? costed.reduce((sum, c) => sum + (c.cost?.totalMinor ?? 0n), 0n) : 0n;

    const saleId = randomUUID();
    const entryDate = addisDate(soldAt);
    const receivingCode = PAYMENT_ACCOUNT_CODE[input.paymentMethod];
    const receivingAccount = await accountId(tx, input.businessId, receivingCode);
    const revenueAccount = await accountId(tx, input.businessId, "4000");

    const revenue = await postJournalEntryInTransaction(
      tx,
      actor,
      {
        businessId: input.businessId,
        entryDate,
        description: `Sale (${input.paymentMethod.replace("_", " ")})`,
        idempotencyKey: `sale:${saleId}`,
        sourceEvent: { type: "sale", id: saleId },
        lines: [
          {
            accountId: receivingAccount,
            debitAmount: formatMinor(normalized.totalMinor),
            creditAmount: "0.00",
            description: "Sale received",
          },
          {
            accountId: revenueAccount,
            debitAmount: "0.00",
            creditAmount: formatMinor(normalized.totalMinor),
            description: "Sales revenue",
          },
        ],
      },
      { trustedSystemPosting: true },
    );

    let cogsEntryId: string | null = null;
    if (allCosted && cogsMinor > 0n) {
      const cogsAccount = await accountId(tx, input.businessId, "5000");
      const inventoryAccount = await accountId(tx, input.businessId, "1200");
      const posted = await postJournalEntryInTransaction(
        tx,
        actor,
        {
          businessId: input.businessId,
          entryDate,
          description: "Cost of goods sold",
          idempotencyKey: `sale-cogs:${saleId}`,
          sourceEvent: { type: "sale_cogs", id: saleId },
          lines: [
            {
              accountId: cogsAccount,
              debitAmount: formatMinor(cogsMinor),
              creditAmount: "0.00",
              description: "Cost of goods sold",
            },
            {
              accountId: inventoryAccount,
              debitAmount: "0.00",
              creditAmount: formatMinor(cogsMinor),
              description: "Finished goods sold",
            },
          ],
        },
        { trustedSystemPosting: true },
      );
      cogsEntryId = posted.entry.id;
    }

    const [saleRow] = await tx
      .insert(sales)
      .values({
        id: saleId,
        businessId: input.businessId,
        clientSaleId: input.clientSaleId,
        requestHash,
        operatorUserId: actor.userId,
        paymentMethod: input.paymentMethod,
        totalAmount: formatMinor(normalized.totalMinor),
        soldAt,
        journalEntryId: revenue.entry.id,
        cogsStatus: cogsEntryId ? "posted" : "pending",
        cogsAmount: cogsEntryId ? formatMinor(cogsMinor) : null,
        cogsJournalEntryId: cogsEntryId,
        cogsPostedAt: cogsEntryId ? new Date() : null,
      })
      .returning();

    for (let i = 0; i < prepared.length; i += 1) {
      const line = prepared[i]!;
      const cost = costed[i]!;
      const lineId = randomUUID();
      const movementId = randomUUID();
      const balanceAfter = cost.balanceBeforeMilli - line.quantityMilli;
      await tx.insert(inventoryStockMovements).values({
        id: movementId,
        businessId: input.businessId,
        inventoryItemId: line.product.inventoryItemId,
        sourceType: "sale",
        sourceId: lineId,
        movementType: "sale",
        quantityDelta: formatMilli(-line.quantityMilli),
        unit: locked.find((l) => l.id === line.product.inventoryItemId)!.baseUnit,
        reason: `Sale ${saleRef(saleRow!.saleNumber)}`,
        reference: saleRef(saleRow!.saleNumber),
        unitCost: null,
        totalCost: cost.cost && cogsEntryId ? formatMinor(cost.cost.totalMinor) : null,
        balanceBefore: formatMilli(cost.balanceBeforeMilli),
        balanceAfter: formatMilli(balanceAfter),
        journalEntryId: cogsEntryId,
        requestHash,
        idempotencyKey: `sale:${saleId}:${lineId}`,
        createdByUserId: actor.userId,
      });
      await tx.insert(saleLines).values({
        id: lineId,
        businessId: input.businessId,
        saleId,
        productId: line.product.id,
        inventoryItemId: line.product.inventoryItemId,
        productName: line.product.name,
        sizeLabel: line.product.sizeLabel,
        quantity: formatMilli(line.quantityMilli),
        unitPrice: formatMinor(line.priceMinor),
        lineTotal: formatMinor(line.totalMinor),
        inventoryMovementId: movementId,
        unitCost: cogsEntryId && cost.cost ? formatUnitCost4(cost.cost.unitCost4) : null,
      });
    }

    await writeAuditLog(
      actor,
      {
        businessId: input.businessId,
        action: "sales.sale_recorded",
        entityType: "sale",
        entityId: saleId,
        newValues: {
          saleRef: saleRef(saleRow!.saleNumber),
          paymentMethod: input.paymentMethod,
          total: formatMinor(normalized.totalMinor),
          lines: prepared.length,
          cogsStatus: cogsEntryId ? "posted" : "pending",
        },
      },
      tx,
    );

    return { replayed: false, sale: await loadSaleView(tx, input.businessId, saleId, false) };
  });
}

// ------------------------------------------------- cost that was waiting

/**
 * Posts the cost of sales that were waiting for a cost, once a cost is known.
 * Each sale is handled in its own transaction, locked, and re-checked, and its cost
 * entry has a fixed key, so running this twice (or at the same time) posts nothing twice.
 */
export async function postPendingCosts(
  actor: AuthenticatedContext,
  businessId: string,
  options: { trusted?: boolean } = {},
) {
  if (!UUID.test(businessId)) throw new Error("Conflict: the business id is not valid");
  if (!options.trusted) {
    await requireBusinessRole(actor, businessId, FOUNDER_ROLES);
  } else {
    await requireActiveMember(actor, businessId, undefined, OPERATOR_ACCESS);
  }
  const pending = await db
    .select({ id: sales.id })
    .from(sales)
    .where(
      and(
        eq(sales.businessId, businessId),
        eq(sales.cogsStatus, "pending"),
        eq(sales.status, "confirmed"),
      ),
    )
    .orderBy(asc(sales.soldAt), asc(sales.saleNumber))
    .limit(200);

  let posted = 0;
  for (const { id } of pending) {
    const done = await db.transaction(async (tx) => {
      await tx
        .select({ id: businesses.id })
        .from(businesses)
        .where(eq(businesses.id, businessId))
        .for("update");
      const [sale] = await tx
        .select()
        .from(sales)
        .where(and(eq(sales.id, id), eq(sales.businessId, businessId)))
        .for("update");
      if (!sale || sale.cogsStatus !== "pending" || sale.status !== "confirmed") return false;
      const lines = await tx
        .select()
        .from(saleLines)
        .where(and(eq(saleLines.saleId, id), eq(saleLines.businessId, businessId)))
        .orderBy(asc(saleLines.id));

      const itemIds = [...new Set(lines.map((l) => l.inventoryItemId))].sort();
      await tx
        .select({ id: inventoryItems.id })
        .from(inventoryItems)
        .where(and(eq(inventoryItems.businessId, businessId), inArray(inventoryItems.id, itemIds)))
        .orderBy(asc(inventoryItems.id))
        .for("update");

      const costs: Array<{ lineId: string; totalMinor: bigint; unitCost4: bigint }> = [];
      for (const line of lines) {
        const basis = await costBasis(tx, businessId, line.inventoryItemId);
        const cost = averageCostMinor(
          basis.valuationMinor,
          basis.balanceMilli,
          parseQuantityMilli(line.quantity),
        );
        // not enough recorded value yet: stay pending rather than guess
        if (!cost || cost.totalMinor > basis.valuationMinor) return false;
        costs.push({ lineId: line.id, ...cost });
      }
      const total = costs.reduce((s, c) => s + c.totalMinor, 0n);
      if (total <= 0n) return false;

      const cogsAccount = await accountId(tx, businessId, "5000");
      const inventoryAccount = await accountId(tx, businessId, "1200");
      const entry = await postJournalEntryInTransaction(
        tx,
        actor,
        {
          businessId,
          entryDate: addisDate(new Date()),
          description: `Cost of goods sold for sale ${saleRef(sale.saleNumber)}`,
          idempotencyKey: `sale-cogs:${sale.id}`,
          sourceEvent: { type: "sale_cogs", id: sale.id },
          lines: [
            {
              accountId: cogsAccount,
              debitAmount: formatMinor(total),
              creditAmount: "0.00",
              description: "Cost of goods sold",
            },
            {
              accountId: inventoryAccount,
              debitAmount: "0.00",
              creditAmount: formatMinor(total),
              description: "Finished goods sold",
            },
          ],
        },
        { trustedSystemPosting: true },
      );
      for (const c of costs) {
        await tx
          .update(saleLines)
          .set({ unitCost: formatUnitCost4(c.unitCost4) })
          .where(and(eq(saleLines.id, c.lineId), sql`${saleLines.unitCost} IS NULL`));
      }
      await tx
        .update(sales)
        .set({
          cogsStatus: "posted",
          cogsAmount: formatMinor(total),
          cogsJournalEntryId: entry.entry.id,
          cogsPostedAt: new Date(),
        })
        .where(and(eq(sales.id, sale.id), eq(sales.cogsStatus, "pending")));
      await writeAuditLog(
        actor,
        {
          businessId,
          action: "sales.cost_posted",
          entityType: "sale",
          entityId: sale.id,
          newValues: { saleRef: saleRef(sale.saleNumber), cost: formatMinor(total) },
        },
        tx,
      );
      return true;
    });
    if (done) posted += 1;
  }
  return { checked: pending.length, posted, stillPending: pending.length - posted };
}

// ---------------------------------------------------------------------- void

/**
 * A founder cancels a sale. Revenue is always reversed with its own entry.
 * Stock is put back only when the founder confirms the products were physically received back.
 */
export async function voidSale(
  actor: AuthenticatedContext,
  input: { businessId: string; saleId: string; reason: string; restoreStock: boolean },
) {
  if (!UUID.test(input.businessId) || !UUID.test(input.saleId)) {
    throw new Error("Conflict: the sale id is not valid");
  }
  const reason = input.reason.trim();
  if (reason.length < 3 || reason.length > 500) {
    throw new Error("Conflict: give a reason of 3 to 500 characters");
  }
  return db.transaction(async (tx) => {
    await requireBusinessRole(actor, input.businessId, FOUNDER_ROLES, tx);
    await tx
      .select({ id: businesses.id })
      .from(businesses)
      .where(eq(businesses.id, input.businessId))
      .for("update");
    const [sale] = await tx
      .select()
      .from(sales)
      .where(and(eq(sales.id, input.saleId), eq(sales.businessId, input.businessId)))
      .for("update");
    if (!sale) throw new Error("Not found: sale not found");
    if (sale.status === "voided") {
      return { replayed: true, sale: await loadSaleView(tx, input.businessId, sale.id, true) };
    }

    await reverseJournalEntryInTransaction(tx, actor, {
      businessId: input.businessId,
      journalEntryId: sale.journalEntryId,
      reason: `Sale ${saleRef(sale.saleNumber)} cancelled: ${reason}`,
      idempotencyKey: `sale-void:${sale.id}`,
      allowSystemSource: true,
    });

    let cogsReversalId: string | null = null;
    if (input.restoreStock && sale.cogsStatus === "posted" && sale.cogsJournalEntryId) {
      const reversal = await reverseJournalEntryInTransaction(tx, actor, {
        businessId: input.businessId,
        journalEntryId: sale.cogsJournalEntryId,
        reason: `Sale ${saleRef(sale.saleNumber)} cancelled, products returned: ${reason}`,
        idempotencyKey: `sale-void-cogs:${sale.id}`,
        allowSystemSource: true,
      });
      cogsReversalId = reversal.entry.id;
    }

    if (input.restoreStock) {
      const lines = await tx
        .select()
        .from(saleLines)
        .where(and(eq(saleLines.saleId, sale.id), eq(saleLines.businessId, input.businessId)))
        .orderBy(asc(saleLines.id));
      const itemIds = [...new Set(lines.map((l) => l.inventoryItemId))].sort();
      const items = await tx
        .select()
        .from(inventoryItems)
        .where(and(eq(inventoryItems.businessId, input.businessId), inArray(inventoryItems.id, itemIds)))
        .orderBy(asc(inventoryItems.id))
        .for("update");
      for (const line of lines) {
        const basis = await costBasis(tx, input.businessId, line.inventoryItemId);
        const qty = parseQuantityMilli(line.quantity);
        let totalCost: string | null = null;
        if (cogsReversalId && line.unitCost) {
          const [whole, frac = ""] = line.unitCost.split(".");
          const unit4 = BigInt(whole!) * 10000n + BigInt(frac.padEnd(4, "0"));
          totalCost = formatMinor((qty * unit4 + 50_000n) / 100_000n);
        }
        await tx.insert(inventoryStockMovements).values({
          businessId: input.businessId,
          inventoryItemId: line.inventoryItemId,
          sourceType: "sale_void",
          sourceId: line.id,
          movementType: "sale_void",
          quantityDelta: formatMilli(qty),
          unit: items.find((i) => i.id === line.inventoryItemId)!.baseUnit,
          reason: `Sale ${saleRef(sale.saleNumber)} cancelled, products returned: ${reason}`,
          reference: saleRef(sale.saleNumber),
          totalCost,
          balanceBefore: formatMilli(basis.balanceMilli),
          balanceAfter: formatMilli(basis.balanceMilli + qty),
          journalEntryId: cogsReversalId,
          idempotencyKey: `sale-void:${sale.id}:${line.id}`,
          createdByUserId: actor.userId,
        });
      }
    }

    await tx
      .update(sales)
      .set({
        status: "voided",
        voidedAt: new Date(),
        voidedByUserId: actor.userId,
        voidReason: reason,
        // a cost that never posted and whose goods came back is no longer owed
        cogsStatus:
          input.restoreStock && sale.cogsStatus === "pending" ? "cancelled" : sale.cogsStatus,
      })
      .where(and(eq(sales.id, sale.id), eq(sales.status, "confirmed")));

    await writeAuditLog(
      actor,
      {
        businessId: input.businessId,
        action: "sales.sale_voided",
        entityType: "sale",
        entityId: sale.id,
        oldValues: { status: "confirmed" },
        newValues: {
          status: "voided",
          reason,
          stockRestored: input.restoreStock,
          saleRef: saleRef(sale.saleNumber),
        },
      },
      tx,
    );
    return { replayed: false, sale: await loadSaleView(tx, input.businessId, sale.id, true) };
  });
}

// --------------------------------------------------------------------- reads

async function readerKind(
  actor: AuthenticatedContext,
  businessId: string,
): Promise<"founder" | "operator"> {
  const membership = await requireActiveMember(actor, businessId, undefined, OPERATOR_ACCESS);
  if (membership.role === "sales_operator") {
    await requireBusinessPermission(actor, businessId, "sales.view_own", undefined, OPERATOR_ACCESS);
    return "operator";
  }
  await requireBusinessRole(actor, businessId, FOUNDER_ROLES);
  return "founder";
}

/** An operator sees only their own sales; a founder sees every sale. Newest first. */
export async function listSales(
  actor: AuthenticatedContext,
  input: { businessId: string; limit?: number; before?: string },
) {
  const kind = await readerKind(actor, input.businessId);
  const limit = Math.min(Math.max(input.limit ?? 50, 1), 100);
  const before = input.before ? new Date(input.before) : null;
  if (before && Number.isNaN(before.getTime())) throw new Error("Conflict: the date is not valid");
  const rows = await db
    .select()
    .from(sales)
    .where(
      and(
        eq(sales.businessId, input.businessId),
        kind === "operator" ? eq(sales.operatorUserId, actor.userId) : undefined,
        before ? lt(sales.soldAt, before) : undefined,
      ),
    )
    .orderBy(desc(sales.soldAt), desc(sales.saleNumber))
    .limit(limit + 1);
  const page = rows.slice(0, limit);
  const lines = page.length
    ? await db
        .select()
        .from(saleLines)
        .where(
          and(
            eq(saleLines.businessId, input.businessId),
            inArray(
              saleLines.saleId,
              page.map((r) => r.id),
            ),
          ),
        )
    : [];
  return {
    sales: page.map((r) =>
      toView(
        r,
        lines.filter((l) => l.saleId === r.id),
        kind === "founder",
      ),
    ),
    hasMore: rows.length > limit,
  };
}

export async function getSale(
  actor: AuthenticatedContext,
  input: { businessId: string; saleId: string },
) {
  const kind = await readerKind(actor, input.businessId);
  if (!UUID.test(input.saleId)) throw new Error("Not found: sale not found");
  const view = await loadSaleView(db, input.businessId, input.saleId, kind === "founder");
  if (!view || (kind === "operator" && view.operatorUserId !== actor.userId)) {
    throw new Error("Not found: sale not found");
  }
  return { sale: view };
}

/** Today's totals (Addis Ababa calendar day) for the caller's own sales, or all sales for a founder. */
export async function todaySummary(actor: AuthenticatedContext, businessId: string) {
  const kind = await readerKind(actor, businessId);
  const today = addisDate(new Date());
  const rows = await db.execute(sql`
    SELECT payment_method, COUNT(*)::int AS count, COALESCE(SUM(total_amount), 0)::text AS total
      FROM sales
     WHERE business_id = ${businessId}
       AND status = 'confirmed'
       AND (sold_at AT TIME ZONE 'Africa/Addis_Ababa')::date = ${today}::date
       ${kind === "operator" ? sql`AND operator_user_id = ${actor.userId}` : sql``}
     GROUP BY payment_method`);
  const byMethod = rows as unknown as Array<{ payment_method: string; count: number; total: string }>;
  let total = 0n;
  let count = 0;
  for (const r of byMethod) {
    total += parseMoneyMinor(r.total, "total");
    count += r.count;
  }
  return {
    date: today,
    salesCount: count,
    totalAmount: formatMinor(total),
    byPaymentMethod: byMethod.map((r) => ({
      paymentMethod: r.payment_method,
      salesCount: r.count,
      totalAmount: r.total,
    })),
  };
}
