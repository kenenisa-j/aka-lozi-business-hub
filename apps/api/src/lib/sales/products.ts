import { and, asc, desc, eq, sql } from "drizzle-orm";
import { randomInt } from "node:crypto";
import { db } from "@/db";
import {
  inventoryItems,
  itemCategories,
  productPrices,
  sellableProducts,
} from "@/db/schema";
import {
  requireBusinessPermission,
  requireBusinessRole,
  writeAuditLog,
  type AuthenticatedContext,
} from "@/lib/auth/authorization";
import { cleanLabel, currentPrice, normalizePrice } from "./sales-rules";

/** Only partners (the founders) set up products and prices. */
const FOUNDER_ROLES = ["partner"] as const;
const FINISHED_CATEGORY = { key: "finished_products", name: "Finished products" };

function newFinishedItemCode(): string {
  const alphabet = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
  const tail = Array.from({ length: 6 }, () => alphabet[randomInt(alphabet.length)]).join("");
  return `FIN-${tail}`;
}

interface ProductView {
  id: string;
  inventoryItemId: string;
  name: string;
  sizeLabel: string;
  unitLabel: string;
  isActive: boolean;
  price: string | null;
  currency: string;
  priceEffectiveFrom: Date | null;
  /** Finished jars on hand right now (never negative). */
  stockOnHand: string;
}

async function loadProducts(businessId: string, onlyActive: boolean): Promise<ProductView[]> {
  const products = await db
    .select()
    .from(sellableProducts)
    .where(
      and(
        eq(sellableProducts.businessId, businessId),
        onlyActive ? eq(sellableProducts.isActive, true) : undefined,
      ),
    )
    .orderBy(asc(sql`lower(${sellableProducts.name})`), asc(sellableProducts.sizeLabel));
  if (products.length === 0) return [];
  const prices = await db
    .select()
    .from(productPrices)
    .where(eq(productPrices.businessId, businessId))
    .orderBy(desc(productPrices.effectiveFrom));
  const stockRows = (await db.execute(sql`
    SELECT inventory_item_id::text AS item, COALESCE(SUM(quantity_delta), 0)::text AS stock
      FROM inventory_stock_movements
     WHERE business_id = ${businessId}
     GROUP BY inventory_item_id`)) as unknown as Array<{ item: string; stock: string }>;
  const stockByItem = new Map(stockRows.map((r) => [r.item, r.stock]));
  return products.map((p) => {
    const mine = prices.filter((row) => row.productId === p.id);
    const current = currentPrice(mine);
    return {
      id: p.id,
      inventoryItemId: p.inventoryItemId,
      name: p.name,
      sizeLabel: p.sizeLabel,
      unitLabel: p.unitLabel,
      isActive: p.isActive,
      price: current?.price ?? null,
      currency: current?.currency ?? "ETB",
      priceEffectiveFrom: current?.effectiveFrom ?? null,
      stockOnHand: stockByItem.get(p.inventoryItemId) ?? "0.000",
    };
  });
}

/**
 * Products with their current price. Founders, managers and accountants see
 * all of them; a sales operator sees only the active ones.
 */
export async function listSellableProducts(actor: AuthenticatedContext, businessId: string) {
  const membership = await requireBusinessPermission(actor, businessId, "products.view", undefined, {
    allowSalesOperator: true,
  });
  const products = await loadProducts(businessId, membership.role === "sales_operator");
  return { products };
}

/** Full price history of one product (founders only). */
export async function listProductPrices(
  actor: AuthenticatedContext,
  input: { businessId: string; productId: string },
) {
  await requireBusinessRole(actor, input.businessId, FOUNDER_ROLES);
  const rows = await db
    .select({
      id: productPrices.id,
      price: productPrices.price,
      currency: productPrices.currency,
      effectiveFrom: productPrices.effectiveFrom,
      createdByUserId: productPrices.createdByUserId,
    })
    .from(productPrices)
    .where(
      and(eq(productPrices.businessId, input.businessId), eq(productPrices.productId, input.productId)),
    )
    .orderBy(desc(productPrices.effectiveFrom));
  return { prices: rows };
}

export async function createSellableProduct(
  actor: AuthenticatedContext,
  input: { businessId: string; name: string; sizeLabel: string; unitLabel?: string; price: string },
) {
  const name = cleanLabel(input.name, "the product name", 120);
  const sizeLabel = cleanLabel(input.sizeLabel, "the size", 40);
  const unitLabel = cleanLabel(input.unitLabel ?? "jar", "the unit", 32);
  const price = normalizePrice(input.price);
  await requireBusinessRole(actor, input.businessId, FOUNDER_ROLES);

  return db.transaction(async (tx) => {
    const duplicate = await tx
      .select({ id: sellableProducts.id })
      .from(sellableProducts)
      .where(
        and(
          eq(sellableProducts.businessId, input.businessId),
          sql`lower(btrim(${sellableProducts.name})) = ${name.toLowerCase()}`,
          sql`lower(btrim(${sellableProducts.sizeLabel})) = ${sizeLabel.toLowerCase()}`,
        ),
      )
      .limit(1);
    if (duplicate[0]) {
      throw new Error(`Conflict: ${name} ${sizeLabel} already exists`);
    }

    // Finished goods are ordinary inventory items in their own category, so
    // there is one inventory system, not two.
    await tx
      .insert(itemCategories)
      .values({
        businessId: input.businessId,
        key: FINISHED_CATEGORY.key,
        name: FINISHED_CATEGORY.name,
        createdByUserId: actor.userId,
      })
      .onConflictDoNothing();
    await tx
      .update(itemCategories)
      .set({ isActive: true, updatedAt: new Date() })
      .where(
        and(
          eq(itemCategories.businessId, input.businessId),
          eq(itemCategories.key, FINISHED_CATEGORY.key),
        ),
      );

    const [item] = await tx
      .insert(inventoryItems)
      .values({
        businessId: input.businessId,
        itemCode: newFinishedItemCode(),
        name: `${name} ${sizeLabel}`,
        category: FINISHED_CATEGORY.key,
        baseUnit: unitLabel,
        isStockTracked: true,
        isActive: true,
      })
      .returning();

    const [product] = await tx
      .insert(sellableProducts)
      .values({
        businessId: input.businessId,
        inventoryItemId: item.id,
        name,
        sizeLabel,
        unitLabel,
        createdByUserId: actor.userId,
      })
      .returning();

    await tx.insert(productPrices).values({
      businessId: input.businessId,
      productId: product.id,
      price,
      createdByUserId: actor.userId,
    });

    await writeAuditLog(
      actor,
      {
        businessId: input.businessId,
        action: "sales.product_created",
        entityType: "sellable_product",
        entityId: product.id,
        newValues: { name, sizeLabel, unitLabel, price, inventoryItemId: item.id },
      },
      tx,
    );
    return { productId: product.id, inventoryItemId: item.id };
  });
}

/** A price change is a NEW price row; earlier prices and past sales are untouched. */
export async function setProductPrice(
  actor: AuthenticatedContext,
  input: { businessId: string; productId: string; price: string },
) {
  const price = normalizePrice(input.price);
  await requireBusinessRole(actor, input.businessId, FOUNDER_ROLES);
  return db.transaction(async (tx) => {
    const [product] = await tx
      .select({ id: sellableProducts.id })
      .from(sellableProducts)
      .where(
        and(
          eq(sellableProducts.id, input.productId),
          eq(sellableProducts.businessId, input.businessId),
        ),
      )
      .limit(1);
    if (!product) throw new Error("Not found: product not found");

    const previous = await tx
      .select({ price: productPrices.price })
      .from(productPrices)
      .where(eq(productPrices.productId, input.productId))
      .orderBy(desc(productPrices.effectiveFrom))
      .limit(1);

    const [row] = await tx
      .insert(productPrices)
      .values({
        businessId: input.businessId,
        productId: input.productId,
        price,
        createdByUserId: actor.userId,
      })
      .returning({ id: productPrices.id, effectiveFrom: productPrices.effectiveFrom });

    await writeAuditLog(
      actor,
      {
        businessId: input.businessId,
        action: "sales.product_price_changed",
        entityType: "sellable_product",
        entityId: input.productId,
        oldValues: { price: previous[0]?.price ?? null },
        newValues: { price },
      },
      tx,
    );
    return { priceId: row.id, price, effectiveFrom: row.effectiveFrom };
  });
}

export async function updateSellableProduct(
  actor: AuthenticatedContext,
  input: { businessId: string; productId: string; name?: string; sizeLabel?: string; isActive?: boolean },
) {
  await requireBusinessRole(actor, input.businessId, FOUNDER_ROLES);
  return db.transaction(async (tx) => {
    const [product] = await tx
      .select()
      .from(sellableProducts)
      .where(
        and(
          eq(sellableProducts.id, input.productId),
          eq(sellableProducts.businessId, input.businessId),
        ),
      )
      .limit(1);
    if (!product) throw new Error("Not found: product not found");

    const name = input.name === undefined ? product.name : cleanLabel(input.name, "the product name", 120);
    const sizeLabel =
      input.sizeLabel === undefined ? product.sizeLabel : cleanLabel(input.sizeLabel, "the size", 40);
    const isActive = input.isActive ?? product.isActive;

    const [updated] = await tx
      .update(sellableProducts)
      .set({ name, sizeLabel, isActive, updatedAt: new Date() })
      .where(eq(sellableProducts.id, product.id))
      .returning();

    // The stock item keeps the same readable name. Its stock is never touched.
    if (name !== product.name || sizeLabel !== product.sizeLabel) {
      await tx
        .update(inventoryItems)
        .set({ name: `${name} ${sizeLabel}` })
        .where(eq(inventoryItems.id, product.inventoryItemId));
    }

    await writeAuditLog(
      actor,
      {
        businessId: input.businessId,
        action: "sales.product_updated",
        entityType: "sellable_product",
        entityId: product.id,
        oldValues: { name: product.name, sizeLabel: product.sizeLabel, isActive: product.isActive },
        newValues: { name, sizeLabel, isActive },
      },
      tx,
    );
    return { productId: updated.id, name, sizeLabel, isActive };
  });
}
