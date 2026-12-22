import { randomUUID } from "node:crypto";
import { and, asc, desc, eq, gte, ilike, inArray, lte, or, sql } from "drizzle-orm";
import { db } from "@/db";
import {
  auditLogs,
  businesses,
  chartOfAccounts,
  inventoryItems,
  inventoryStockMovements,
  productionBatches,
  productionLosses,
  productionMaterials,
  productionOutputs,
  sellableProducts,
} from "@/db/schema";
import {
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
import { averageCostMinor, addisDate } from "@/lib/sales/sale-math";
import { costBasis } from "@/lib/sales/sales";
import {
  allocateCost,
  assertCanComplete,
  batchHash,
  formatMilli,
  formatMinor,
  normalizeBatch,
  parseMilli,
  yieldSummary,
  type BatchInput,
} from "./production-rules";

type Transaction = Parameters<Parameters<typeof db.transaction>[0]>[0];
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export const batchRef = (n: number) => `PB-${String(n).padStart(5, "0")}`;

async function accountId(tx: Transaction, businessId: string, code: string): Promise<string> {
  const [row] = await tx
    .select({ id: chartOfAccounts.id, isActive: chartOfAccounts.isActive })
    .from(chartOfAccounts)
    .where(and(eq(chartOfAccounts.businessId, businessId), eq(chartOfAccounts.accountCode, code)));
  if (!row || !row.isActive) throw new Error(`Conflict: the ledger account ${code} is not available`);
  return row.id;
}

function assertBusinessId(value: string) {
  if (!UUID.test(value)) throw new Error("Conflict: the business id is not valid");
}

// -------------------------------------------------------------- reading views

function toMilli(value: string): bigint {
  return parseMilli(value, "a quantity", true);
}

async function loadBatchView(tx: Transaction | typeof db, businessId: string, batchId: string) {
  const [batch] = await tx
    .select()
    .from(productionBatches)
    .where(and(eq(productionBatches.id, batchId), eq(productionBatches.businessId, businessId)));
  if (!batch) return null;
  const [materials, outputs, losses] = await Promise.all([
    tx.select().from(productionMaterials).where(eq(productionMaterials.batchId, batchId)).orderBy(asc(productionMaterials.createdAt), asc(productionMaterials.id)),
    tx.select().from(productionOutputs).where(eq(productionOutputs.batchId, batchId)).orderBy(asc(productionOutputs.createdAt), asc(productionOutputs.id)),
    tx.select().from(productionLosses).where(eq(productionLosses.batchId, batchId)).orderBy(asc(productionLosses.createdAt), asc(productionLosses.id)),
  ]);
  const lineIds = [...materials, ...outputs, ...losses].map((l) => l.id);
  const movementIds = [...materials, ...outputs, ...losses].flatMap((l) => (l.movementId ? [l.movementId] : []));
  const movements =
    lineIds.length === 0
      ? []
      : await tx
          .select({
            id: inventoryStockMovements.id,
            inventoryItemId: inventoryStockMovements.inventoryItemId,
            itemName: inventoryItems.name,
            sourceType: inventoryStockMovements.sourceType,
            quantityDelta: inventoryStockMovements.quantityDelta,
            unit: inventoryStockMovements.unit,
            totalCost: inventoryStockMovements.totalCost,
            balanceBefore: inventoryStockMovements.balanceBefore,
            balanceAfter: inventoryStockMovements.balanceAfter,
            createdAt: inventoryStockMovements.createdAt,
          })
          .from(inventoryStockMovements)
          .innerJoin(inventoryItems, eq(inventoryItems.id, inventoryStockMovements.inventoryItemId))
          .where(
            and(
              eq(inventoryStockMovements.businessId, businessId),
              or(
                movementIds.length ? inArray(inventoryStockMovements.id, movementIds) : sql`false`,
                and(eq(inventoryStockMovements.sourceType, "production_reversal"), inArray(inventoryStockMovements.sourceId, lineIds)),
              ),
            ),
          )
          .orderBy(asc(inventoryStockMovements.createdAt), asc(inventoryStockMovements.id));
  const audit = await tx
    .select({ action: auditLogs.action, actorUserId: auditLogs.actorUserId, createdAt: auditLogs.createdAt, newValues: auditLogs.newValues })
    .from(auditLogs)
    .where(and(eq(auditLogs.businessId, businessId), eq(auditLogs.entityType, "production_batch"), eq(auditLogs.entityId, batchId)))
    .orderBy(asc(auditLogs.createdAt));

  const materialUnits = materials.map((m) => ({ quantityMilli: toMilli(m.quantity), unit: m.unit }));
  const lossUnits = losses.map((l) => ({ quantityMilli: toMilli(l.quantity), unit: l.unit }));
  const actual = outputs.reduce((s, o) => s + toMilli(o.totalWeightKg), 0n);
  const containers = outputs.reduce((s, o) => s + toMilli(o.containers), 0n);
  return {
    id: batch.id,
    batchNumber: batchRef(batch.batchNumber),
    clientBatchId: batch.clientBatchId,
    productName: batch.productName,
    productionDate: batch.productionDate,
    notes: batch.notes,
    responsibleName: batch.responsibleName,
    status: batch.status,
    createdByUserId: batch.createdByUserId,
    createdAt: batch.createdAt,
    completedByUserId: batch.completedByUserId,
    completedAt: batch.completedAt,
    reversedByUserId: batch.reversedByUserId,
    reversedAt: batch.reversedAt,
    reversalReason: batch.reversalReason,
    totalContainers: formatMilli(containers),
    totalOutputKg: formatMilli(actual),
    yield: yieldSummary(materialUnits, lossUnits, actual),
    cost: {
      status: batch.status === "draft" ? null : batch.costStatus,
      materialCost: batch.materialCost,
    },
    materials: materials.map((m) => ({ id: m.id, inventoryItemId: m.inventoryItemId, itemName: m.itemName, quantity: m.quantity, unit: m.unit, totalCost: m.totalCost })),
    outputs: outputs.map((o) => ({ id: o.id, productId: o.productId, productName: o.productName, sizeLabel: o.sizeLabel, containers: o.containers, totalWeightKg: o.totalWeightKg, totalCost: o.totalCost })),
    losses: losses.map((l) => ({ id: l.id, lossType: l.lossType, inventoryItemId: l.inventoryItemId, label: l.label, quantity: l.quantity, unit: l.unit, reason: l.reason, notes: l.notes, totalCost: l.totalCost })),
    movements,
    audit,
  };
}

/** Items that can be used up or lost in production, with stock on hand. */
export async function listProductionMaterials(actor: AuthenticatedContext, businessId: string) {
  assertBusinessId(businessId);
  await requireBusinessPermission(actor, businessId, "production.view", undefined);
  const rows = (await db.execute(sql`
    SELECT i.id::text AS id, i.item_code, i.name, i.category, i.base_unit,
           COALESCE(SUM(m.quantity_delta), 0)::text AS stock,
           EXISTS (SELECT 1 FROM sellable_products sp WHERE sp.inventory_item_id = i.id) AS is_finished
      FROM inventory_items i
      LEFT JOIN inventory_stock_movements m ON m.inventory_item_id = i.id AND m.business_id = i.business_id
     WHERE i.business_id = ${businessId} AND i.is_active AND i.is_stock_tracked
     GROUP BY i.id
     ORDER BY lower(i.name)`)) as unknown as Array<{
    id: string; item_code: string; name: string; category: string; base_unit: string; stock: string; is_finished: boolean;
  }>;
  const items = [];
  for (const r of rows) {
    const basis = await costBasis(db as unknown as Transaction, businessId, r.id);
    const avg = averageCostMinor(basis.valuationMinor, basis.balanceMilli, 1000n);
    items.push({
      id: r.id,
      itemCode: r.item_code,
      name: r.name,
      category: r.category,
      unit: r.base_unit,
      stock: r.stock,
      isFinishedProduct: r.is_finished,
      /** Average cost per unit when a cost is recorded; null otherwise. */
      unitCost: avg ? formatMinor(avg.totalMinor) : null,
    });
  }
  return { items };
}

export async function productionSummary(actor: AuthenticatedContext, businessId: string) {
  assertBusinessId(businessId);
  await requireBusinessPermission(actor, businessId, "production.view", undefined);
  const today = addisDate(new Date());
  const [t] = (await db.execute(sql`
    SELECT COUNT(DISTINCT b.id)::int AS batches,
           COALESCE(SUM(o.containers), 0)::text AS containers,
           COALESCE(SUM(o.total_weight_kg), 0)::text AS weight
      FROM production_batches b
      LEFT JOIN production_outputs o ON o.batch_id = b.id
     WHERE b.business_id = ${businessId} AND b.status = 'completed' AND b.production_date = ${today}::date`)) as unknown as Array<{ batches: number; containers: string; weight: string }>;
  const stock = (await db.execute(sql`
    SELECT i.id::text AS id, i.name, i.category, i.base_unit,
           COALESCE(SUM(m.quantity_delta), 0)::text AS stock,
           EXISTS (SELECT 1 FROM sellable_products sp WHERE sp.inventory_item_id = i.id) AS is_finished
      FROM inventory_items i
      LEFT JOIN inventory_stock_movements m ON m.inventory_item_id = i.id AND m.business_id = i.business_id
     WHERE i.business_id = ${businessId} AND i.is_active AND i.is_stock_tracked
     GROUP BY i.id`)) as unknown as Array<{ id: string; name: string; category: string; base_unit: string; stock: string; is_finished: boolean }>;
  const group = (pick: (r: (typeof stock)[number]) => boolean) =>
    stock
      .filter(pick)
      .map((r) => ({ id: r.id, name: r.name, unit: r.base_unit, stock: formatMilli(toMilli(r.stock.replace(/^-/, "0"))) }))
      .sort((a, b) => a.name.localeCompare(b.name));
  const PACKAGING = ["packaging_materials", "jars_and_lids", "labels"];
  const recent = await listBatches(actor, { businessId, limit: 5 });
  return {
    date: today,
    today: { batches: t?.batches ?? 0, containers: t?.containers ?? "0.000", weightKg: t?.weight ?? "0.000" },
    stock: {
      rawPeanuts: group((r) => !r.is_finished && r.category === "peanuts"),
      ingredients: group((r) => !r.is_finished && r.category === "other_raw_materials"),
      packaging: group((r) => !r.is_finished && PACKAGING.includes(r.category)),
      finishedProducts: group((r) => r.is_finished),
    },
    lowStock: stock
      .filter((r) => toMilli(r.stock.replace(/^-/, "0")) === 0n)
      .map((r) => ({ id: r.id, name: r.name, unit: r.base_unit, isFinishedProduct: r.is_finished })),
    recent: recent.batches,
  };
}

export async function listBatches(
  actor: AuthenticatedContext,
  input: { businessId: string; q?: string; status?: string; from?: string; to?: string; productId?: string; limit?: number },
) {
  assertBusinessId(input.businessId);
  await requireBusinessPermission(actor, input.businessId, "production.view", undefined);
  const limit = Math.min(Math.max(input.limit ?? 50, 1), 100);
  const digits = input.q?.replace(/\D/g, "");
  const rows = await db
    .select()
    .from(productionBatches)
    .where(
      and(
        eq(productionBatches.businessId, input.businessId),
        input.status && ["draft", "completed", "reversed"].includes(input.status) ? eq(productionBatches.status, input.status) : undefined,
        input.from && /^\d{4}-\d{2}-\d{2}$/.test(input.from) ? gte(productionBatches.productionDate, input.from) : undefined,
        input.to && /^\d{4}-\d{2}-\d{2}$/.test(input.to) ? lte(productionBatches.productionDate, input.to) : undefined,
        input.productId && UUID.test(input.productId)
          ? sql`exists (select 1 from production_outputs o where o.batch_id = ${productionBatches.id} and o.product_id = ${input.productId})`
          : undefined,
        input.q?.trim()
          ? or(
              ilike(productionBatches.productName, `%${input.q.trim().replace(/[%_]/g, "")}%`),
              ilike(productionBatches.responsibleName, `%${input.q.trim().replace(/[%_]/g, "")}%`),
              digits ? eq(productionBatches.batchNumber, Number(digits)) : undefined,
            )
          : undefined,
      ),
    )
    .orderBy(desc(productionBatches.productionDate), desc(productionBatches.batchNumber))
    .limit(limit);
  const ids = rows.map((r) => r.id);
  const outputs = ids.length ? await db.select().from(productionOutputs).where(inArray(productionOutputs.batchId, ids)) : [];
  return {
    batches: rows.map((b) => {
      const mine = outputs.filter((o) => o.batchId === b.id);
      return {
        id: b.id,
        batchNumber: batchRef(b.batchNumber),
        clientBatchId: b.clientBatchId,
        productName: b.productName,
        productionDate: b.productionDate,
        responsibleName: b.responsibleName,
        status: b.status,
        totalContainers: formatMilli(mine.reduce((s, o) => s + toMilli(o.containers), 0n)),
        totalOutputKg: formatMilli(mine.reduce((s, o) => s + toMilli(o.totalWeightKg), 0n)),
        products: mine.map((o) => `${o.productName} ${o.sizeLabel}`),
        costStatus: b.status === "draft" ? null : b.costStatus,
      };
    }),
  };
}

export async function getBatch(actor: AuthenticatedContext, input: { businessId: string; batchId: string }) {
  assertBusinessId(input.businessId);
  await requireBusinessPermission(actor, input.businessId, "production.view", undefined);
  if (!UUID.test(input.batchId)) throw new Error("Not found: production batch not found");
  const view = await loadBatchView(db, input.businessId, input.batchId);
  if (!view) throw new Error("Not found: production batch not found");
  return { batch: view };
}

// ---------------------------------------------------------- save / complete

/**
 * Saves a batch (draft) and, when asked, completes it. Safe to repeat: the same
 * clientBatchId never makes a second batch or a second set of stock movements.
 * Completion is one transaction: every movement and the status change commit
 * together, or nothing does.
 */
export async function saveBatch(actor: AuthenticatedContext, input: BatchInput & { businessId: string }) {
  assertBusinessId(input.businessId);
  const n = normalizeBatch(input);
  if (input.complete) assertCanComplete(n);
  const hash = batchHash(input.clientBatchId, n, input.productionDate);

  return db.transaction(async (tx) => {
    await requireBusinessPermission(actor, input.businessId, "production.manage", tx);
    const [business] = await tx.select({ id: businesses.id }).from(businesses).where(eq(businesses.id, input.businessId)).for("update");
    if (!business) throw new Error("Not found: business not found");

    const [existing] = await tx
      .select()
      .from(productionBatches)
      .where(and(eq(productionBatches.businessId, input.businessId), eq(productionBatches.clientBatchId, input.clientBatchId)))
      .for("update");
    if (existing && existing.status !== "draft") {
      if (existing.contentHash !== hash) {
        throw new Error("Conflict: this batch was already completed with different details");
      }
      return { replayed: true, batch: await loadBatchView(tx, input.businessId, existing.id) };
    }

    // Items and products must belong to this business and be usable.
    const materialIds = n.materials.map((m) => m.inventoryItemId);
    const lossItemIds = n.losses.flatMap((l) => (l.inventoryItemId ? [l.inventoryItemId] : []));
    const products = n.outputs.length
      ? await tx.select().from(sellableProducts).where(and(eq(sellableProducts.businessId, input.businessId), inArray(sellableProducts.id, n.outputs.map((o) => o.productId))))
      : [];
    const productById = new Map(products.map((p) => [p.id, p]));
    for (const o of n.outputs) {
      const p = productById.get(o.productId);
      if (!p) throw new Error("Conflict: a finished product does not exist");
      if (!p.isActive) throw new Error(`Conflict: ${p.name} ${p.sizeLabel} is no longer produced`);
    }
    const finishedItemIds = new Set(products.map((p) => p.inventoryItemId));
    const allItemIds = [...new Set([...materialIds, ...lossItemIds, ...products.map((p) => p.inventoryItemId)])].sort();
    const items = allItemIds.length
      ? await tx.select().from(inventoryItems).where(and(eq(inventoryItems.businessId, input.businessId), inArray(inventoryItems.id, allItemIds))).orderBy(asc(inventoryItems.id)).for("update")
      : [];
    const itemById = new Map(items.map((i) => [i.id, i]));
    for (const id of [...materialIds, ...lossItemIds]) {
      const it = itemById.get(id);
      if (!it) throw new Error("Conflict: a material does not exist");
      if (!it.isActive || !it.isStockTracked) throw new Error(`Conflict: ${it.name} cannot be used in production`);
    }
    for (const id of materialIds) {
      if (finishedItemIds.has(id) || (await isFinishedItem(tx, input.businessId, id))) {
        throw new Error("Conflict: finished products cannot be used up as materials");
      }
    }

    // Save the draft content (replacing any earlier draft content).
    let batchId: string;
    let batchNumber: number;
    if (existing) {
      batchId = existing.id;
      batchNumber = existing.batchNumber;
      await tx.delete(productionMaterials).where(eq(productionMaterials.batchId, batchId));
      await tx.delete(productionOutputs).where(eq(productionOutputs.batchId, batchId));
      await tx.delete(productionLosses).where(eq(productionLosses.batchId, batchId));
      await tx
        .update(productionBatches)
        .set({
          contentHash: hash,
          productName: n.productName,
          productionDate: input.productionDate,
          notes: n.notes,
          responsibleName: n.responsibleName,
          updatedAt: new Date(),
        })
        .where(eq(productionBatches.id, batchId));
    } else {
      batchId = randomUUID();
      const [created] = await tx
        .insert(productionBatches)
        .values({
          id: batchId,
          businessId: input.businessId,
          clientBatchId: input.clientBatchId,
          contentHash: hash,
          productName: n.productName,
          productionDate: input.productionDate,
          notes: n.notes,
          responsibleName: n.responsibleName,
          createdByUserId: actor.userId,
        })
        .returning();
      batchNumber = created!.batchNumber;
    }
    const ref = batchRef(batchNumber);

    const matRows = n.materials.map((m) => ({
      id: randomUUID(),
      businessId: input.businessId,
      batchId,
      inventoryItemId: m.inventoryItemId,
      itemName: itemById.get(m.inventoryItemId)!.name,
      quantity: formatMilli(m.quantityMilli),
      unit: itemById.get(m.inventoryItemId)!.baseUnit,
    }));
    const outRows = n.outputs.map((o) => {
      const p = productById.get(o.productId)!;
      return {
        id: randomUUID(),
        businessId: input.businessId,
        batchId,
        productId: p.id,
        inventoryItemId: p.inventoryItemId,
        productName: p.name,
        sizeLabel: p.sizeLabel,
        containers: formatMilli(o.containersMilli),
        totalWeightKg: formatMilli(o.weightMilli),
      };
    });
    const lossRows = n.losses.map((l) => {
      const item = l.inventoryItemId ? itemById.get(l.inventoryItemId)! : null;
      return {
        id: randomUUID(),
        businessId: input.businessId,
        batchId,
        lossType: l.lossType,
        inventoryItemId: l.inventoryItemId,
        label: item ? item.name : (l.label as string),
        quantity: formatMilli(l.quantityMilli),
        unit: item ? item.baseUnit : (l.unit as string),
        reason: l.reason,
        notes: l.notes,
      };
    });
    if (matRows.length) await tx.insert(productionMaterials).values(matRows);
    if (outRows.length) await tx.insert(productionOutputs).values(outRows);
    if (lossRows.length) await tx.insert(productionLosses).values(lossRows);

    if (!input.complete) {
      await writeAuditLog(
        actor,
        { businessId: input.businessId, action: existing ? "production.draft_updated" : "production.draft_saved", entityType: "production_batch", entityId: batchId, newValues: { batchNumber: ref } },
        tx,
      );
      return { replayed: false, batch: await loadBatchView(tx, input.businessId, batchId) };
    }

    // -------- completion: stock first (checked), then movements, then status.
    // Total each item needs: what is used plus what is lost, against stock plus what this batch makes.
    const needed = new Map<string, bigint>();
    for (const m of n.materials) needed.set(m.inventoryItemId, (needed.get(m.inventoryItemId) ?? 0n) + m.quantityMilli);
    for (const l of n.losses) if (l.inventoryItemId) needed.set(l.inventoryItemId, (needed.get(l.inventoryItemId) ?? 0n) + l.quantityMilli);
    const made = new Map<string, bigint>();
    for (const o of outRows) made.set(o.inventoryItemId, (made.get(o.inventoryItemId) ?? 0n) + toMilli(o.containers));
    for (const [itemId, need] of needed) {
      const summary = await computeItemStockSummary(tx, input.businessId, itemId);
      const available = summary.balanceMilli + (made.get(itemId) ?? 0n);
      if (need > available) {
        const it = itemById.get(itemId)!;
        throw new Error(`Conflict: not enough ${it.name}. ${formatMilli(summary.balanceMilli)} ${it.baseUnit} in stock, ${formatMilli(need)} needed.`);
      }
    }

    // Cost of what is used: only when every material has a recorded cost.
    const matCosts: Array<{ totalMinor: bigint } | null> = [];
    for (const m of n.materials) {
      const basis = await costBasis(tx, input.businessId, m.inventoryItemId);
      const c = averageCostMinor(basis.valuationMinor, basis.balanceMilli, m.quantityMilli);
      matCosts.push(c ? { totalMinor: c.totalMinor } : null);
    }
    const complete = matCosts.every((c) => c !== null);
    const totalMaterialCost = complete ? matCosts.reduce((s, c) => s + (c as { totalMinor: bigint }).totalMinor, 0n) : 0n;

    const movementBase = (itemId: string, type: string, lineId: string, delta: bigint, before: bigint, cost: bigint | null, journalId: string | null) => ({
      id: randomUUID(),
      businessId: input.businessId,
      inventoryItemId: itemId,
      sourceType: type,
      sourceId: lineId,
      movementType: type,
      quantityDelta: formatMilli(delta),
      unit: itemById.get(itemId)!.baseUnit,
      reason: `Production batch ${ref}`,
      reference: ref,
      unitCost: null,
      totalCost: cost === null ? null : formatMinor(cost),
      balanceBefore: formatMilli(before),
      balanceAfter: formatMilli(before + delta),
      journalEntryId: journalId,
      requestHash: hash,
      idempotencyKey: `${type}:${batchId}:${lineId}`,
      createdByUserId: actor.userId,
    });

    // 1. materials out
    const matMovementIds: string[] = [];
    for (let i = 0; i < matRows.length; i += 1) {
      const row = matRows[i]!;
      const qty = toMilli(row.quantity);
      const summary = await computeItemStockSummary(tx, input.businessId, row.inventoryItemId);
      const cost = complete ? (matCosts[i] as { totalMinor: bigint }).totalMinor : null;
      const mv = movementBase(row.inventoryItemId, "production_consumption", row.id, -qty, summary.balanceMilli, cost, null);
      await tx.insert(inventoryStockMovements).values(mv);
      matMovementIds.push(mv.id);
      await tx.update(productionMaterials).set({ movementId: mv.id, totalCost: cost === null ? null : formatMinor(cost) }).where(eq(productionMaterials.id, row.id));
    }

    // 2. finished products in (cost = what was used, shared by weight)
    const shares = complete ? allocateCost(totalMaterialCost, outRows.map((o) => ({ weightMilli: toMilli(o.totalWeightKg), containersMilli: toMilli(o.containers) }))) : [];
    for (let i = 0; i < outRows.length; i += 1) {
      const row = outRows[i]!;
      const summary = await computeItemStockSummary(tx, input.businessId, row.inventoryItemId);
      const cost = complete ? (shares[i] as bigint) : null;
      const mv = movementBase(row.inventoryItemId, "production_output", row.id, toMilli(row.containers), summary.balanceMilli, cost, null);
      await tx.insert(inventoryStockMovements).values(mv);
      await tx.update(productionOutputs).set({ movementId: mv.id, totalCost: cost === null ? null : formatMinor(cost) }).where(eq(productionOutputs.id, row.id));
    }

    // 3. losses (own movements; costed ones are expensed once)
    const lossCosts: Array<bigint | null> = [];
    for (const row of lossRows) {
      if (!row.inventoryItemId) { lossCosts.push(null); continue; }
      const basis = await costBasis(tx, input.businessId, row.inventoryItemId);
      const c = averageCostMinor(basis.valuationMinor, basis.balanceMilli, toMilli(row.quantity));
      lossCosts.push(c ? c.totalMinor : null);
    }
    const lossTotal = lossCosts.reduce<bigint>((s, c) => s + (c ?? 0n), 0n);
    let lossJournalId: string | null = null;
    if (lossTotal > 0n) {
      const expense = await accountId(tx, input.businessId, "5100");
      const inventory = await accountId(tx, input.businessId, "1200");
      const posted = await postJournalEntryInTransaction(
        tx,
        actor,
        {
          businessId: input.businessId,
          entryDate: input.productionDate,
          description: `Production losses, batch ${ref}`,
          idempotencyKey: `production-loss:${batchId}`,
          sourceEvent: { type: "production_loss", id: batchId },
          lines: [
            { accountId: expense, debitAmount: formatMinor(lossTotal), creditAmount: "0.00", description: `Materials lost in batch ${ref}` },
            { accountId: inventory, debitAmount: "0.00", creditAmount: formatMinor(lossTotal), description: "Inventory lost in production" },
          ],
        },
        { trustedSystemPosting: true },
      );
      lossJournalId = posted.entry.id;
    }
    for (let i = 0; i < lossRows.length; i += 1) {
      const row = lossRows[i]!;
      if (!row.inventoryItemId) continue;
      const summary = await computeItemStockSummary(tx, input.businessId, row.inventoryItemId);
      const cost = lossCosts[i] ?? null;
      const mv = movementBase(row.inventoryItemId, "production_loss", row.id, -toMilli(row.quantity), summary.balanceMilli, cost, cost ? lossJournalId : null);
      await tx.insert(inventoryStockMovements).values(mv);
      await tx.update(productionLosses).set({ movementId: mv.id, totalCost: cost === null ? null : formatMinor(cost) }).where(eq(productionLosses.id, row.id));
    }

    const [done] = await tx
      .update(productionBatches)
      .set({
        status: "completed",
        costStatus: complete ? "complete" : "incomplete",
        materialCost: complete ? formatMinor(totalMaterialCost) : null,
        lossJournalEntryId: lossJournalId,
        completedByUserId: actor.userId,
        completedAt: new Date(),
        updatedAt: new Date(),
      })
      .where(and(eq(productionBatches.id, batchId), eq(productionBatches.status, "draft")))
      .returning({ id: productionBatches.id });
    if (!done) throw new Error("Conflict: this batch was completed by someone else");

    await writeAuditLog(
      actor,
      {
        businessId: input.businessId,
        action: "production.batch_completed",
        entityType: "production_batch",
        entityId: batchId,
        newValues: {
          batchNumber: ref,
          materials: matRows.length,
          outputs: outRows.length,
          losses: lossRows.length,
          costStatus: complete ? "complete" : "incomplete",
        },
      },
      tx,
    );
    return { replayed: false, batch: await loadBatchView(tx, input.businessId, batchId) };
  });
}

async function isFinishedItem(tx: Transaction, businessId: string, itemId: string) {
  const [row] = await tx
    .select({ id: sellableProducts.id })
    .from(sellableProducts)
    .where(and(eq(sellableProducts.businessId, businessId), eq(sellableProducts.inventoryItemId, itemId)))
    .limit(1);
  return Boolean(row);
}

// ------------------------------------------------------------------ correction

/**
 * Founders undo a completed batch with new, opposite stock movements (the original
 * records stay). Finished products can only be taken back while they are still in stock.
 */
export async function reverseBatch(
  actor: AuthenticatedContext,
  input: { businessId: string; batchId: string; reason: string },
) {
  assertBusinessId(input.businessId);
  if (!UUID.test(input.batchId)) throw new Error("Not found: production batch not found");
  const reason = input.reason.trim();
  if (reason.length < 3 || reason.length > 500) throw new Error("Conflict: give a reason of 3 to 500 characters");
  return db.transaction(async (tx) => {
    await requireBusinessRole(actor, input.businessId, ["partner"], tx);
    await tx.select({ id: businesses.id }).from(businesses).where(eq(businesses.id, input.businessId)).for("update");
    const [batch] = await tx
      .select()
      .from(productionBatches)
      .where(and(eq(productionBatches.id, input.batchId), eq(productionBatches.businessId, input.businessId)))
      .for("update");
    if (!batch) throw new Error("Not found: production batch not found");
    if (batch.status === "reversed") return { replayed: true, batch: await loadBatchView(tx, input.businessId, batch.id) };
    if (batch.status !== "completed") throw new Error("Conflict: only a completed batch can be corrected");
    const ref = batchRef(batch.batchNumber);

    const [materials, outputs, losses] = await Promise.all([
      tx.select().from(productionMaterials).where(eq(productionMaterials.batchId, batch.id)),
      tx.select().from(productionOutputs).where(eq(productionOutputs.batchId, batch.id)),
      tx.select().from(productionLosses).where(eq(productionLosses.batchId, batch.id)),
    ]);
    const itemIds = [...new Set([...materials.map((m) => m.inventoryItemId), ...outputs.map((o) => o.inventoryItemId), ...losses.flatMap((l) => (l.inventoryItemId ? [l.inventoryItemId] : []))])].sort();
    const items = await tx.select().from(inventoryItems).where(and(eq(inventoryItems.businessId, input.businessId), inArray(inventoryItems.id, itemIds))).orderBy(asc(inventoryItems.id)).for("update");
    const unitOf = new Map(items.map((i) => [i.id, i.baseUnit]));

    // Products taken back must still be in stock.
    for (const o of outputs) {
      const s = await computeItemStockSummary(tx, input.businessId, o.inventoryItemId);
      if (s.balanceMilli < toMilli(o.containers)) {
        throw new Error(`Conflict: ${o.productName} ${o.sizeLabel} from this batch has already been sold or used. It cannot be taken back.`);
      }
    }

    if (batch.lossJournalEntryId) {
      await reverseJournalEntryInTransaction(tx, actor, {
        businessId: input.businessId,
        journalEntryId: batch.lossJournalEntryId,
        reason: `Batch ${ref} corrected: ${reason}`,
        idempotencyKey: `production-reversal:${batch.id}`,
        allowSystemSource: true,
      });
    }

    const lines: Array<{ id: string; itemId: string; delta: bigint; cost: string | null }> = [
      ...outputs.map((o) => ({ id: o.id, itemId: o.inventoryItemId, delta: -toMilli(o.containers), cost: o.totalCost })),
      ...materials.map((m) => ({ id: m.id, itemId: m.inventoryItemId, delta: toMilli(m.quantity), cost: m.totalCost })),
      ...losses.flatMap((l) => (l.inventoryItemId && l.movementId ? [{ id: l.id, itemId: l.inventoryItemId, delta: toMilli(l.quantity), cost: l.totalCost }] : [])),
    ];
    for (const line of lines) {
      const s = await computeItemStockSummary(tx, input.businessId, line.itemId);
      await tx.insert(inventoryStockMovements).values({
        businessId: input.businessId,
        inventoryItemId: line.itemId,
        sourceType: "production_reversal",
        sourceId: line.id,
        movementType: "production_reversal",
        quantityDelta: formatMilli(line.delta),
        unit: unitOf.get(line.itemId)!,
        reason: `Batch ${ref} corrected: ${reason}`,
        reference: ref,
        totalCost: line.cost,
        balanceBefore: formatMilli(s.balanceMilli),
        balanceAfter: formatMilli(s.balanceMilli + line.delta),
        idempotencyKey: `production-reversal:${batch.id}:${line.id}`,
        createdByUserId: actor.userId,
      });
    }
    await tx
      .update(productionBatches)
      .set({ status: "reversed", reversedAt: new Date(), reversedByUserId: actor.userId, reversalReason: reason, updatedAt: new Date() })
      .where(and(eq(productionBatches.id, batch.id), eq(productionBatches.status, "completed")));
    await writeAuditLog(
      actor,
      { businessId: input.businessId, action: "production.batch_reversed", entityType: "production_batch", entityId: batch.id, oldValues: { status: "completed" }, newValues: { status: "reversed", reason, batchNumber: ref } },
      tx,
    );
    return { replayed: false, batch: await loadBatchView(tx, input.businessId, batch.id) };
  });
}

