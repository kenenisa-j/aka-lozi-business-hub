import { randomUUID } from "node:crypto";
import { and, desc, eq, sql } from "drizzle-orm";
import { db } from "@/db";
import {
  businesses,
  chartOfAccounts,
  inventoryItems,
  inventoryStockMovements,
  supplierGoodsReceiptItems,
} from "@/db/schema";
import {
  requireBusinessPermission,
  writeAuditLog,
  type AuthenticatedContext,
} from "@/lib/auth/authorization";
import { postJournalEntryInTransaction } from "@/lib/finance/ledger";
import {
  calculateExpenseLineTotal,
  formatScaledBigIntToDecimal,
  parseDecimalToScaledBigInt,
} from "@/lib/finance/money";
import { hashCanonicalRequest } from "@/lib/finance/payment-integrity";

type Transaction = Parameters<Parameters<typeof db.transaction>[0]>[0];

export type StockAdjustmentDirection = "increase" | "decrease";
export type StockConsumptionPurpose =
  | "internal_use"
  | "damaged_or_spoiled"
  | "operating_expense"
  | "raw_material_production";

const UUID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/;

function assertUuid(value: string, label: string): string {
  const normalized = value.trim();
  if (!UUID_PATTERN.test(normalized)) {
    throw new Error(`Conflict: ${label} must be a valid UUID`);
  }
  return normalized;
}

function requiredText(value: string, field: string, max: number): string {
  const normalized = value.trim();
  if (!normalized || normalized.length > max) {
    throw new Error(`Conflict: ${field} must be 1 to ${max} characters`);
  }
  return normalized;
}

function optionalText(
  value: string | null | undefined,
  field: string,
  max: number,
): string | null {
  if (value === undefined || value === null) {
    return null;
  }
  const normalized = value.trim();
  if (!normalized) {
    return null;
  }
  if (normalized.length > max) {
    throw new Error(`Conflict: ${field} must be ${max} characters or fewer`);
  }
  return normalized;
}

function normalizePositiveQuantity(value: string, label = "quantity"): {
  formatted: string;
  milli: bigint;
} {
  let milli: bigint;
  try {
    milli = parseDecimalToScaledBigInt(value, 3);
  } catch {
    throw new Error(`Conflict: ${label} must be a valid decimal up to 3 decimal places`);
  }
  if (milli <= 0n) {
    throw new Error(`Conflict: ${label} must be greater than zero`);
  }
  return {
    formatted: formatScaledBigIntToDecimal(milli, 3),
    milli,
  };
}

function normalizeNonNegativeMoney(
  value: string | null | undefined,
  label = "unitCost",
): {
  formatted: string;
  minor: bigint;
} {
  const raw = value === undefined || value === null ? "0.00" : value;
  let minor: bigint;
  try {
    minor = parseDecimalToScaledBigInt(raw, 2);
  } catch {
    throw new Error(`Conflict: ${label} must be a valid decimal up to 2 decimal places`);
  }
  if (minor < 0n) {
    throw new Error(`Conflict: ${label} cannot be negative`);
  }
  return {
    formatted: formatScaledBigIntToDecimal(minor, 2),
    minor,
  };
}

function normalizeEntryDate(entryDate?: string | null): string {
  if (!entryDate) {
    return new Date().toISOString().slice(0, 10);
  }
  const normalized = entryDate.trim();
  if (!DATE_PATTERN.test(normalized)) {
    throw new Error("Conflict: entryDate must be in YYYY-MM-DD format");
  }
  return normalized;
}

function getPgErrorCode(error: unknown): string | null {
  if (!error || typeof error !== "object") {
    return null;
  }
  const err = error as { code?: unknown; cause?: { code?: unknown } };
  if (typeof err.code === "string") {
    return err.code;
  }
  if (err.cause && typeof err.cause.code === "string") {
    return err.cause.code;
  }
  return null;
}

async function requireBusinessAndPermission(
  tx: Transaction,
  actor: AuthenticatedContext,
  businessId: string,
  permission: "inventory.view" | "inventory.manage",
  lockBusiness = false,
) {
  const query = tx
    .select({ id: businesses.id })
    .from(businesses)
    .where(eq(businesses.id, businessId));
  const [business] = lockBusiness ? await query.for("update") : await query;
  if (!business) {
    throw new Error("Not found: business not found");
  }
  await requireBusinessPermission(actor, businessId, permission, tx);
}

async function lockInventoryItem(
  tx: Transaction,
  businessId: string,
  itemId: string,
  options: { requireActive: boolean },
) {
  const [item] = await tx
    .select()
    .from(inventoryItems)
    .where(
      and(
        eq(inventoryItems.id, itemId),
        eq(inventoryItems.businessId, businessId),
      ),
    )
    .for("update");
  if (!item) {
    throw new Error("Not found: inventory item not found");
  }
  if (options.requireActive && !item.isActive) {
    throw new Error("Conflict: inactive inventory items cannot accept stock movements");
  }
  return item;
}

export async function computeItemStockSummary(
  tx: Transaction,
  businessId: string,
  itemId: string,
): Promise<{
  balanceMilli: bigint;
  currentBalance: string;
  totalValuedCost: string;
  movementCount: number;
}> {
  const rows = await tx
    .select({
      quantityDelta: inventoryStockMovements.quantityDelta,
      sourceType: inventoryStockMovements.sourceType,
      totalCost: inventoryStockMovements.totalCost,
      recognizedAmount: supplierGoodsReceiptItems.recognizedAmount,
    })
    .from(inventoryStockMovements)
    .leftJoin(
      supplierGoodsReceiptItems,
      and(
        eq(inventoryStockMovements.sourceType, "supplier_goods_receipt"),
        eq(inventoryStockMovements.sourceId, supplierGoodsReceiptItems.id),
        eq(inventoryStockMovements.businessId, supplierGoodsReceiptItems.businessId),
      ),
    )
    .where(
      and(
        eq(inventoryStockMovements.businessId, businessId),
        eq(inventoryStockMovements.inventoryItemId, itemId),
      ),
    );

  let balanceMilli = 0n;
  let valuationMinor = 0n;
  for (const row of rows) {
    const deltaMilli = parseDecimalToScaledBigInt(row.quantityDelta, 3);
    balanceMilli += deltaMilli;

    const rawCost =
      row.totalCost ??
      (row.sourceType === "supplier_goods_receipt" ? row.recognizedAmount : null);
    if (rawCost !== null && rawCost !== undefined) {
      const costMinor = parseDecimalToScaledBigInt(rawCost, 2);
      valuationMinor += deltaMilli >= 0n ? costMinor : -costMinor;
    }
  }

  return {
    balanceMilli,
    currentBalance: formatScaledBigIntToDecimal(balanceMilli, 3),
    totalValuedCost: formatScaledBigIntToDecimal(valuationMinor, 2),
    movementCount: rows.length,
  };
}

async function findSystemAccountId(
  tx: Transaction,
  businessId: string,
  accountCode: string,
): Promise<string> {
  const [account] = await tx
    .select({
      id: chartOfAccounts.id,
      isActive: chartOfAccounts.isActive,
    })
    .from(chartOfAccounts)
    .where(
      and(
        eq(chartOfAccounts.businessId, businessId),
        eq(chartOfAccounts.accountCode, accountCode),
      ),
    );
  if (!account || !account.isActive) {
    throw new Error(
      `Conflict: active system ledger account ${accountCode} is required`,
    );
  }
  return account.id;
}

async function findIdempotentMovement(
  tx: Transaction,
  businessId: string,
  idempotencyKey: string,
  requestHash: string,
) {
  const [existing] = await tx
    .select()
    .from(inventoryStockMovements)
    .where(
      and(
        eq(inventoryStockMovements.businessId, businessId),
        eq(inventoryStockMovements.idempotencyKey, idempotencyKey),
      ),
    );
  if (!existing) {
    return null;
  }
  if (existing.requestHash !== requestHash) {
    throw new Error(
      "Conflict: idempotency key already used with different request parameters",
    );
  }
  return existing;
}

export async function getInventoryItemDetails(
  actor: AuthenticatedContext,
  businessId: string,
  itemId: string,
) {
  const normalizedBusinessId = assertUuid(businessId, "businessId");
  const normalizedItemId = assertUuid(itemId, "itemId");

  return db.transaction(async (tx) => {
    await requireBusinessAndPermission(
      tx,
      actor,
      normalizedBusinessId,
      "inventory.view",
      false,
    );

    const [item] = await tx
      .select()
      .from(inventoryItems)
      .where(
        and(
          eq(inventoryItems.id, normalizedItemId),
          eq(inventoryItems.businessId, normalizedBusinessId),
        ),
      );
    if (!item) {
      throw new Error("Not found: inventory item not found");
    }

    const summary = await computeItemStockSummary(
      tx,
      normalizedBusinessId,
      normalizedItemId,
    );

    return {
      ...item,
      currentBalance: summary.currentBalance,
      totalValuedCost: summary.totalValuedCost,
      movementCount: summary.movementCount,
    };
  });
}

export async function updateInventoryItem(
  actor: AuthenticatedContext,
  input: {
    businessId: string;
    itemId: string;
    name?: string;
    itemCode?: string;
    description?: string | null;
    baseUnit?: string;
    isActive?: boolean;
  },
) {
  const businessId = assertUuid(input.businessId, "businessId");
  const itemId = assertUuid(input.itemId, "itemId");

  const hasUpdates =
    input.name !== undefined ||
    input.itemCode !== undefined ||
    input.description !== undefined ||
    input.baseUnit !== undefined ||
    input.isActive !== undefined;

  if (!hasUpdates) {
    throw new Error("Conflict: at least one field must be provided to update");
  }

  return db.transaction(async (tx) => {
    await requireBusinessAndPermission(tx, actor, businessId, "inventory.manage", true);
    const existing = await lockInventoryItem(tx, businessId, itemId, {
      requireActive: false,
    });

    const nextName =
      input.name !== undefined
        ? requiredText(input.name, "name", 160)
        : existing.name;
    const nextItemCode =
      input.itemCode !== undefined
        ? requiredText(input.itemCode, "itemCode", 64).toUpperCase()
        : existing.itemCode;
    const nextDescription =
      input.description !== undefined
        ? optionalText(input.description, "description", 1000)
        : existing.description;
    const nextBaseUnit =
      input.baseUnit !== undefined
        ? requiredText(input.baseUnit, "baseUnit", 32)
        : existing.baseUnit;
    const nextIsActive =
      input.isActive !== undefined ? input.isActive : existing.isActive;

    if (nextBaseUnit !== existing.baseUnit) {
      const [existingMovement] = await tx
        .select({ id: inventoryStockMovements.id })
        .from(inventoryStockMovements)
        .where(
          and(
            eq(inventoryStockMovements.businessId, businessId),
            eq(inventoryStockMovements.inventoryItemId, itemId),
          ),
        )
        .limit(1);
      if (existingMovement) {
        throw new Error(
          "Conflict: cannot change baseUnit after stock movements have been recorded",
        );
      }
    }

    let updated;
    try {
      [updated] = await tx
        .update(inventoryItems)
        .set({
          name: nextName,
          itemCode: nextItemCode,
          description: nextDescription,
          baseUnit: nextBaseUnit,
          isActive: nextIsActive,
          updatedAt: new Date(),
        })
        .where(
          and(
            eq(inventoryItems.id, itemId),
            eq(inventoryItems.businessId, businessId),
          ),
        )
        .returning();
    } catch (error) {
      if (getPgErrorCode(error) === "23505") {
        throw new Error(
          "Conflict: inventory item code already exists for this business",
        );
      }
      throw error;
    }

    await writeAuditLog(
      actor,
      {
        businessId,
        action: "procurement.inventory_item_updated",
        entityType: "inventory_item",
        entityId: itemId,
        oldValues: {
          name: existing.name,
          itemCode: existing.itemCode,
          description: existing.description,
          baseUnit: existing.baseUnit,
          isActive: existing.isActive,
        },
        newValues: {
          name: updated.name,
          itemCode: updated.itemCode,
          description: updated.description,
          baseUnit: updated.baseUnit,
          isActive: updated.isActive,
        },
      },
      tx,
    );

    const summary = await computeItemStockSummary(tx, businessId, itemId);
    return {
      ...updated,
      currentBalance: summary.currentBalance,
      totalValuedCost: summary.totalValuedCost,
      movementCount: summary.movementCount,
    };
  });
}

export async function recordOpeningStock(
  actor: AuthenticatedContext,
  input: {
    businessId: string;
    itemId: string;
    quantity: string;
    unitCost?: string | null;
    entryDate?: string | null;
    reference?: string | null;
    reason?: string | null;
    idempotencyKey: string;
  },
) {
  const businessId = assertUuid(input.businessId, "businessId");
  const itemId = assertUuid(input.itemId, "itemId");
  const idempotencyKey = requiredText(input.idempotencyKey, "idempotencyKey", 200);
  const qty = normalizePositiveQuantity(input.quantity, "quantity");
  const unitCost = normalizeNonNegativeMoney(input.unitCost, "unitCost");
  const entryDate = normalizeEntryDate(input.entryDate);
  const reference = optionalText(input.reference, "reference", 120);
  const reason =
    optionalText(input.reason, "reason", 500) ?? "Opening stock balance";
  const totalCost = calculateExpenseLineTotal(qty.formatted, unitCost.formatted);

  const requestHash = hashCanonicalRequest({
    operation: "opening_stock",
    businessId,
    itemId,
    quantity: qty.formatted,
    unitCost: unitCost.formatted,
    entryDate,
    reference,
    reason,
  });

  return db.transaction(async (tx) => {
    await requireBusinessAndPermission(tx, actor, businessId, "inventory.manage", true);
    const item = await lockInventoryItem(tx, businessId, itemId, {
      requireActive: true,
    });

    const replayed = await findIdempotentMovement(
      tx,
      businessId,
      idempotencyKey,
      requestHash,
    );
    if (replayed) {
      const summary = await computeItemStockSummary(tx, businessId, itemId);
      return {
        replayed: true,
        movement: replayed,
        currentBalance: summary.currentBalance,
        totalValuedCost: summary.totalValuedCost,
      };
    }

    const [existingOpening] = await tx
      .select({ id: inventoryStockMovements.id })
      .from(inventoryStockMovements)
      .where(
        and(
          eq(inventoryStockMovements.businessId, businessId),
          eq(inventoryStockMovements.inventoryItemId, itemId),
          eq(inventoryStockMovements.sourceType, "opening_stock"),
        ),
      )
      .limit(1);
    if (existingOpening) {
      throw new Error(
        "Conflict: opening stock has already been recorded for this inventory item",
      );
    }

    const summaryBefore = await computeItemStockSummary(tx, businessId, itemId);
    const balanceBefore = summaryBefore.currentBalance;
    const balanceAfter = formatScaledBigIntToDecimal(
      summaryBefore.balanceMilli + qty.milli,
      3,
    );

    const movementId = randomUUID();
    let journalEntryId: string | null = null;
    if (parseDecimalToScaledBigInt(totalCost, 2) > 0n) {
      const inventoryAccountId = await findSystemAccountId(tx, businessId, "1200");
      const retainedEarningsAccountId = await findSystemAccountId(
        tx,
        businessId,
        "3100",
      );
      const posted = await postJournalEntryInTransaction(tx, actor, {
        businessId,
        entryDate,
        description: `Opening stock for ${item.itemCode} (${item.name})`,
        idempotencyKey: `inventory-opening:${idempotencyKey}`,
        sourceEvent: {
          type: "inventory_opening_stock",
          id: movementId,
        },
        lines: [
          {
            accountId: inventoryAccountId,
            debitAmount: totalCost,
            creditAmount: "0.00",
            description: `Opening stock Dr Inventory (${qty.formatted} ${item.baseUnit})`,
          },
          {
            accountId: retainedEarningsAccountId,
            debitAmount: "0.00",
            creditAmount: totalCost,
            description: `Opening stock Cr Equity (${qty.formatted} ${item.baseUnit})`,
          },
        ],
      });
      journalEntryId = posted.entry.id;
    }

    const [movement] = await tx
      .insert(inventoryStockMovements)
      .values({
        id: movementId,
        businessId,
        inventoryItemId: itemId,
        sourceType: "opening_stock",
        sourceId: movementId,
        movementType: "opening_stock",
        quantityDelta: qty.formatted,
        unit: item.baseUnit,
        reason,
        reference,
        unitCost: unitCost.formatted,
        totalCost,
        balanceBefore,
        balanceAfter,
        journalEntryId,
        requestHash,
        idempotencyKey,
        createdByUserId: actor.userId,
      })
      .returning();

    await writeAuditLog(
      actor,
      {
        businessId,
        action: "inventory.opening_stock_recorded",
        entityType: "inventory_stock_movement",
        entityId: movement.id,
        newValues: {
          inventoryItemId: itemId,
          quantity: qty.formatted,
          unit: item.baseUnit,
          unitCost: unitCost.formatted,
          totalCost,
          balanceBefore,
          balanceAfter,
          journalEntryId,
          reference,
        },
      },
      tx,
    );

    const summaryAfter = await computeItemStockSummary(tx, businessId, itemId);
    return {
      replayed: false,
      movement,
      currentBalance: summaryAfter.currentBalance,
      totalValuedCost: summaryAfter.totalValuedCost,
    };
  });
}

export async function recordStockAdjustment(
  actor: AuthenticatedContext,
  input: {
    businessId: string;
    itemId: string;
    direction: StockAdjustmentDirection;
    quantity: string;
    reason: string;
    reference?: string | null;
    unitCost?: string | null;
    entryDate?: string | null;
    idempotencyKey: string;
  },
) {
  const businessId = assertUuid(input.businessId, "businessId");
  const itemId = assertUuid(input.itemId, "itemId");
  const idempotencyKey = requiredText(input.idempotencyKey, "idempotencyKey", 200);
  const reason = requiredText(input.reason, "reason", 500);
  const reference = optionalText(input.reference, "reference", 120);
  const qty = normalizePositiveQuantity(input.quantity, "quantity");
  const unitCost = normalizeNonNegativeMoney(input.unitCost, "unitCost");
  const entryDate = normalizeEntryDate(input.entryDate);
  const totalCost = calculateExpenseLineTotal(qty.formatted, unitCost.formatted);

  const requestHash = hashCanonicalRequest({
    operation: "stock_adjustment",
    businessId,
    itemId,
    direction: input.direction,
    quantity: qty.formatted,
    unitCost: unitCost.formatted,
    entryDate,
    reference,
    reason,
  });

  return db.transaction(async (tx) => {
    await requireBusinessAndPermission(tx, actor, businessId, "inventory.manage", true);
    const item = await lockInventoryItem(tx, businessId, itemId, {
      requireActive: true,
    });

    const replayed = await findIdempotentMovement(
      tx,
      businessId,
      idempotencyKey,
      requestHash,
    );
    if (replayed) {
      const summary = await computeItemStockSummary(tx, businessId, itemId);
      return {
        replayed: true,
        movement: replayed,
        currentBalance: summary.currentBalance,
        totalValuedCost: summary.totalValuedCost,
      };
    }

    const summaryBefore = await computeItemStockSummary(tx, businessId, itemId);
    const deltaMilli = input.direction === "increase" ? qty.milli : -qty.milli;
    const balanceAfterMilli = summaryBefore.balanceMilli + deltaMilli;

    if (balanceAfterMilli < 0n) {
      throw new Error(
        "Conflict: insufficient inventory stock; adjustment would result in negative balance",
      );
    }

    const balanceBefore = summaryBefore.currentBalance;
    const balanceAfter = formatScaledBigIntToDecimal(balanceAfterMilli, 3);
    const quantityDelta = formatScaledBigIntToDecimal(deltaMilli, 3);
    const movementType =
      input.direction === "increase"
        ? "adjustment_increase"
        : "adjustment_decrease";

    const movementId = randomUUID();
    let journalEntryId: string | null = null;
    if (parseDecimalToScaledBigInt(totalCost, 2) > 0n) {
      const inventoryAccountId = await findSystemAccountId(tx, businessId, "1200");
      const operatingExpenseAccountId = await findSystemAccountId(
        tx,
        businessId,
        "5100",
      );
      const posted = await postJournalEntryInTransaction(tx, actor, {
        businessId,
        entryDate,
        description: `Stock adjustment (${input.direction}) for ${item.itemCode}: ${reason}`,
        idempotencyKey: `inventory-adjust:${idempotencyKey}`,
        sourceEvent: {
          type: "inventory_stock_adjustment",
          id: movementId,
        },
        lines:
          input.direction === "increase"
            ? [
                {
                  accountId: inventoryAccountId,
                  debitAmount: totalCost,
                  creditAmount: "0.00",
                  description: `Stock adjustment increase (${qty.formatted} ${item.baseUnit})`,
                },
                {
                  accountId: operatingExpenseAccountId,
                  debitAmount: "0.00",
                  creditAmount: totalCost,
                  description: `Inventory adjustment credit (${reason})`,
                },
              ]
            : [
                {
                  accountId: operatingExpenseAccountId,
                  debitAmount: totalCost,
                  creditAmount: "0.00",
                  description: `Stock adjustment decrease (${reason})`,
                },
                {
                  accountId: inventoryAccountId,
                  debitAmount: "0.00",
                  creditAmount: totalCost,
                  description: `Inventory reduction (${qty.formatted} ${item.baseUnit})`,
                },
              ],
      });
      journalEntryId = posted.entry.id;
    }

    const [movement] = await tx
      .insert(inventoryStockMovements)
      .values({
        id: movementId,
        businessId,
        inventoryItemId: itemId,
        sourceType: "stock_adjustment",
        sourceId: movementId,
        movementType,
        quantityDelta,
        unit: item.baseUnit,
        reason,
        reference,
        unitCost: unitCost.formatted,
        totalCost,
        balanceBefore,
        balanceAfter,
        journalEntryId,
        requestHash,
        idempotencyKey,
        createdByUserId: actor.userId,
      })
      .returning();

    await writeAuditLog(
      actor,
      {
        businessId,
        action: "inventory.stock_adjusted",
        entityType: "inventory_stock_movement",
        entityId: movement.id,
        newValues: {
          inventoryItemId: itemId,
          direction: input.direction,
          quantityDelta,
          unit: item.baseUnit,
          reason,
          reference,
          unitCost: unitCost.formatted,
          totalCost,
          balanceBefore,
          balanceAfter,
          journalEntryId,
        },
      },
      tx,
    );

    const summaryAfter = await computeItemStockSummary(tx, businessId, itemId);
    return {
      replayed: false,
      movement,
      currentBalance: summaryAfter.currentBalance,
      totalValuedCost: summaryAfter.totalValuedCost,
    };
  });
}

export async function recordStockConsumption(
  actor: AuthenticatedContext,
  input: {
    businessId: string;
    itemId: string;
    quantity: string;
    purpose: StockConsumptionPurpose;
    reason: string;
    reference?: string | null;
    unitCost?: string | null;
    entryDate?: string | null;
    idempotencyKey: string;
  },
) {
  const businessId = assertUuid(input.businessId, "businessId");
  const itemId = assertUuid(input.itemId, "itemId");
  const idempotencyKey = requiredText(input.idempotencyKey, "idempotencyKey", 200);
  const reason = requiredText(input.reason, "reason", 500);
  const reference = optionalText(input.reference, "reference", 120);
  const qty = normalizePositiveQuantity(input.quantity, "quantity");
  const unitCost = normalizeNonNegativeMoney(input.unitCost, "unitCost");
  const entryDate = normalizeEntryDate(input.entryDate);
  const totalCost = calculateExpenseLineTotal(qty.formatted, unitCost.formatted);

  const requestHash = hashCanonicalRequest({
    operation: "stock_consumption",
    businessId,
    itemId,
    purpose: input.purpose,
    quantity: qty.formatted,
    unitCost: unitCost.formatted,
    entryDate,
    reference,
    reason,
  });

  return db.transaction(async (tx) => {
    await requireBusinessAndPermission(tx, actor, businessId, "inventory.manage", true);
    const item = await lockInventoryItem(tx, businessId, itemId, {
      requireActive: true,
    });

    const replayed = await findIdempotentMovement(
      tx,
      businessId,
      idempotencyKey,
      requestHash,
    );
    if (replayed) {
      const summary = await computeItemStockSummary(tx, businessId, itemId);
      return {
        replayed: true,
        movement: replayed,
        currentBalance: summary.currentBalance,
        totalValuedCost: summary.totalValuedCost,
        accountingPosted: Boolean(replayed.journalEntryId),
      };
    }

    const summaryBefore = await computeItemStockSummary(tx, businessId, itemId);
    const balanceAfterMilli = summaryBefore.balanceMilli - qty.milli;
    if (balanceAfterMilli < 0n) {
      throw new Error(
        "Conflict: insufficient inventory stock for consumption",
      );
    }

    const balanceBefore = summaryBefore.currentBalance;
    const balanceAfter = formatScaledBigIntToDecimal(balanceAfterMilli, 3);
    const quantityDelta = formatScaledBigIntToDecimal(-qty.milli, 3);
    const storedReason = `[${input.purpose}] ${reason}`;

    const movementId = randomUUID();
    let journalEntryId: string | null = null;
    if (
      input.purpose !== "raw_material_production" &&
      parseDecimalToScaledBigInt(totalCost, 2) > 0n
    ) {
      const operatingExpenseAccountId = await findSystemAccountId(
        tx,
        businessId,
        "5100",
      );
      const inventoryAccountId = await findSystemAccountId(tx, businessId, "1200");
      const posted = await postJournalEntryInTransaction(tx, actor, {
        businessId,
        entryDate,
        description: `Stock consumption (${input.purpose}) for ${item.itemCode}: ${reason}`,
        idempotencyKey: `inventory-consume:${idempotencyKey}`,
        sourceEvent: {
          type: "inventory_stock_consumption",
          id: movementId,
        },
        lines: [
          {
            accountId: operatingExpenseAccountId,
            debitAmount: totalCost,
            creditAmount: "0.00",
            description: `Stock consumption (${input.purpose}): ${reason}`,
          },
          {
            accountId: inventoryAccountId,
            debitAmount: "0.00",
            creditAmount: totalCost,
            description: `Inventory issued (${qty.formatted} ${item.baseUnit})`,
          },
        ],
      });
      journalEntryId = posted.entry.id;
    }

    const [movement] = await tx
      .insert(inventoryStockMovements)
      .values({
        id: movementId,
        businessId,
        inventoryItemId: itemId,
        sourceType: "stock_consumption",
        sourceId: movementId,
        movementType: "consumption",
        quantityDelta,
        unit: item.baseUnit,
        reason: storedReason,
        reference,
        unitCost: unitCost.formatted,
        totalCost,
        balanceBefore,
        balanceAfter,
        journalEntryId,
        requestHash,
        idempotencyKey,
        createdByUserId: actor.userId,
      })
      .returning();

    await writeAuditLog(
      actor,
      {
        businessId,
        action: "inventory.stock_consumed",
        entityType: "inventory_stock_movement",
        entityId: movement.id,
        newValues: {
          inventoryItemId: itemId,
          purpose: input.purpose,
          quantityDelta,
          unit: item.baseUnit,
          reason,
          reference,
          unitCost: unitCost.formatted,
          totalCost,
          balanceBefore,
          balanceAfter,
          journalEntryId,
        },
      },
      tx,
    );

    const summaryAfter = await computeItemStockSummary(tx, businessId, itemId);
    return {
      replayed: false,
      movement,
      currentBalance: summaryAfter.currentBalance,
      totalValuedCost: summaryAfter.totalValuedCost,
      accountingPosted: Boolean(journalEntryId),
    };
  });
}

export async function listInventoryStockMovements(
  actor: AuthenticatedContext,
  businessId: string,
  itemId: string,
  options: { limit?: number; offset?: number } = {},
) {
  const normalizedBusinessId = assertUuid(businessId, "businessId");
  const normalizedItemId = assertUuid(itemId, "itemId");
  const limit = Math.min(Math.max(options.limit ?? 20, 1), 100);
  const offset = Math.max(options.offset ?? 0, 0);

  return db.transaction(async (tx) => {
    await requireBusinessAndPermission(
      tx,
      actor,
      normalizedBusinessId,
      "inventory.view",
      false,
    );

    const [item] = await tx
      .select()
      .from(inventoryItems)
      .where(
        and(
          eq(inventoryItems.id, normalizedItemId),
          eq(inventoryItems.businessId, normalizedBusinessId),
        ),
      );
    if (!item) {
      throw new Error("Not found: inventory item not found");
    }

    const [{ totalCount }] = await tx
      .select({ totalCount: sql<number>`count(*)::int` })
      .from(inventoryStockMovements)
      .where(
        and(
          eq(inventoryStockMovements.businessId, normalizedBusinessId),
          eq(inventoryStockMovements.inventoryItemId, normalizedItemId),
        ),
      );

    const movements = await tx
      .select()
      .from(inventoryStockMovements)
      .where(
        and(
          eq(inventoryStockMovements.businessId, normalizedBusinessId),
          eq(inventoryStockMovements.inventoryItemId, normalizedItemId),
        ),
      )
      .orderBy(
        desc(inventoryStockMovements.createdAt),
        desc(inventoryStockMovements.id),
      )
      .limit(limit)
      .offset(offset);

    const summary = await computeItemStockSummary(
      tx,
      normalizedBusinessId,
      normalizedItemId,
    );

    return {
      item,
      currentBalance: summary.currentBalance,
      totalValuedCost: summary.totalValuedCost,
      pagination: {
        limit,
        offset,
        totalCount,
      },
      movements,
    };
  });
}
