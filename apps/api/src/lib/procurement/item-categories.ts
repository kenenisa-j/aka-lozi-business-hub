import { and, asc, eq, sql } from "drizzle-orm";
import { db } from "@/db";
import { itemCategories } from "@/db/schema";
import {
  requireActiveMember,
  requireBusinessRole,
  writeAuditLog,
  type AuthenticatedContext,
} from "@/lib/auth/authorization";

type Transaction = Parameters<Parameters<typeof db.transaction>[0]>[0];
type Executor = Pick<Transaction, "select" | "insert">;

/** The categories every business starts with. Founders can add more or hide these. */
export const DEFAULT_ITEM_CATEGORIES: readonly { key: string; name: string }[] = [
  { key: "peanuts", name: "Peanuts" },
  { key: "packaging_materials", name: "Packaging materials" },
  { key: "jars_and_lids", name: "Jars & lids" },
  { key: "labels", name: "Labels" },
  { key: "other_raw_materials", name: "Other raw materials" },
  { key: "production_equipment", name: "Production equipment" },
  { key: "maintenance_materials", name: "Maintenance materials" },
  { key: "other_business_supplies", name: "Other business supplies" },
];

/** Partners and managers manage the list. */
const MANAGER_ROLES = ["partner", "manager"] as const;

export function slugifyCategoryName(name: string): string {
  const slug = name
    .trim()
    .toLowerCase()
    .replace(/&/g, " and ")
    .replace(/[^a-z0-9]+/g, "_")
    .replace(/^_+|_+$/g, "")
    .slice(0, 50);
  return slug || "category";
}

/** Businesses created after the migration get the starting list on first use. */
async function ensureDefaults(executor: Executor, businessId: string) {
  const [existing] = await executor
    .select({ id: itemCategories.id })
    .from(itemCategories)
    .where(eq(itemCategories.businessId, businessId))
    .limit(1);
  if (existing) return;
  await executor
    .insert(itemCategories)
    .values(DEFAULT_ITEM_CATEGORIES.map((c) => ({ businessId, key: c.key, name: c.name })))
    .onConflictDoNothing();
}

const columns = {
  id: itemCategories.id,
  key: itemCategories.key,
  name: itemCategories.name,
  isActive: itemCategories.isActive,
};

export async function listItemCategories(actor: AuthenticatedContext, businessId: string) {
  await requireActiveMember(actor, businessId);
  await ensureDefaults(db, businessId);
  const rows = await db
    .select(columns)
    .from(itemCategories)
    .where(eq(itemCategories.businessId, businessId))
    .orderBy(asc(sql`lower(${itemCategories.name})`));
  return { categories: rows };
}

export async function createItemCategory(
  actor: AuthenticatedContext,
  input: { businessId: string; name: string },
) {
  const name = input.name.trim().replace(/\s+/g, " ");
  if (!name || name.length > 60) {
    throw new Error("Conflict: a category name must be 1 to 60 characters");
  }
  await requireBusinessRole(actor, input.businessId, MANAGER_ROLES);

  return db.transaction(async (tx) => {
    await ensureDefaults(tx, input.businessId);
    const same = await tx
      .select(columns)
      .from(itemCategories)
      .where(
        and(
          eq(itemCategories.businessId, input.businessId),
          sql`lower(btrim(${itemCategories.name})) = ${name.toLowerCase()}`,
        ),
      )
      .limit(1);
    if (same[0]) {
      // Same name again: bring it back if it was hidden, otherwise return it as is.
      if (!same[0].isActive) {
        const [revived] = await tx
          .update(itemCategories)
          .set({ isActive: true, updatedAt: new Date() })
          .where(eq(itemCategories.id, same[0].id))
          .returning(columns);
        return { category: revived, created: false };
      }
      return { category: same[0], created: false };
    }

    const base = slugifyCategoryName(name);
    let key = base;
    for (let attempt = 2; attempt < 50; attempt++) {
      const [taken] = await tx
        .select({ id: itemCategories.id })
        .from(itemCategories)
        .where(and(eq(itemCategories.businessId, input.businessId), eq(itemCategories.key, key)))
        .limit(1);
      if (!taken) break;
      key = `${base}_${attempt}`;
    }

    const [created] = await tx
      .insert(itemCategories)
      .values({
        businessId: input.businessId,
        key,
        name,
        createdByUserId: actor.userId,
      })
      .returning(columns);
    await writeAuditLog(
      actor,
      {
        businessId: input.businessId,
        action: "item_category.created",
        entityType: "item_category",
        entityId: created.id,
        newValues: { key, name },
      },
      tx,
    );
    return { category: created, created: true };
  });
}

export async function updateItemCategory(
  actor: AuthenticatedContext,
  input: { businessId: string; categoryId: string; name?: string; isActive?: boolean },
) {
  await requireBusinessRole(actor, input.businessId, MANAGER_ROLES);
  return db.transaction(async (tx) => {
    const [current] = await tx
      .select(columns)
      .from(itemCategories)
      .where(
        and(eq(itemCategories.id, input.categoryId), eq(itemCategories.businessId, input.businessId)),
      )
      .for("update");
    if (!current) throw new Error("Not found: category not found");

    const changes: Partial<typeof itemCategories.$inferInsert> = { updatedAt: new Date() };
    if (input.name !== undefined) {
      const name = input.name.trim().replace(/\s+/g, " ");
      if (!name || name.length > 60) {
        throw new Error("Conflict: a category name must be 1 to 60 characters");
      }
      const clash = await tx
        .select({ id: itemCategories.id })
        .from(itemCategories)
        .where(
          and(
            eq(itemCategories.businessId, input.businessId),
            sql`lower(btrim(${itemCategories.name})) = ${name.toLowerCase()}`,
            sql`${itemCategories.id} <> ${input.categoryId}`,
          ),
        )
        .limit(1);
      if (clash[0]) throw new Error("Conflict: another category already uses that name");
      changes.name = name;
    }
    if (input.isActive !== undefined) changes.isActive = input.isActive;

    // The key never changes, so items and orders that use it keep working.
    const [updated] = await tx
      .update(itemCategories)
      .set(changes)
      .where(eq(itemCategories.id, input.categoryId))
      .returning(columns);
    await writeAuditLog(
      actor,
      {
        businessId: input.businessId,
        action: "item_category.updated",
        entityType: "item_category",
        entityId: input.categoryId,
        oldValues: { name: current.name, isActive: current.isActive },
        newValues: { name: updated.name, isActive: updated.isActive },
      },
      tx,
    );
    return { category: updated };
  });
}

/** Throws unless every key is an active category of this business. */
export async function assertActiveCategories(
  executor: Pick<Transaction, "select" | "insert">,
  businessId: string,
  keys: readonly string[],
) {
  await ensureDefaults(executor, businessId);
  const wanted = [...new Set(keys)];
  if (wanted.length === 0) return;
  const rows = await executor
    .select({ key: itemCategories.key, isActive: itemCategories.isActive })
    .from(itemCategories)
    .where(eq(itemCategories.businessId, businessId));
  const active = new Set(rows.filter((r) => r.isActive).map((r) => r.key));
  const missing = wanted.filter((k) => !active.has(k));
  if (missing.length > 0) {
    throw new Error("Conflict: choose an existing, active category for every item");
  }
}
