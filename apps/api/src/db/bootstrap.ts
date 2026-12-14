import crypto from "node:crypto";
import { eq, sql } from "drizzle-orm";
import { db } from "./index";
import {
  AKA_LOZI_NAME,
  AKA_LOZI_SLUG,
  bootstrapFoundersSchema,
  type BootstrapFoundersInput,
  EQUAL_FOUNDER_SHARES,
} from "./bootstrap-schema";
import {
  auditLogs,
  businesses,
  businessMembers,
  businessSettings,
  profiles,
} from "./schema";

export {
  AKA_LOZI_NAME,
  AKA_LOZI_SLUG,
  bootstrapFoundersSchema,
  type BootstrapFoundersInput,
  EQUAL_FOUNDER_SHARES,
};

export const EXPECTED_TOTAL_FOUNDER_SHARES = 3;

/**
 * One-time transactional bootstrap for the AKA LOZI workspace and its three equal founders
 * (Kenenisa Jaleto, Abdurahman Kero, Abdisa).
 *
 * - Acquires a transaction-scoped PostgreSQL advisory lock to prevent concurrent execution.
 * - Verifies all three Supabase Auth users exist in `auth.users` before creating anything.
 * - Assigns `ownershipShares = 1` to each founder (total = 3 shares, exact 1/3 each).
 * - Assigns `role = "partner"` to all three founders equally.
 * - Rejects repeated execution if the `aka-lozi` workspace already exists.
 * - Must only be invoked from a trusted server/CLI context, never from unauthenticated clients.
 */
export async function bootstrapAkaLoziWorkspace(
  rawInput: BootstrapFoundersInput,
) {
  const { founders } = bootstrapFoundersSchema.parse(rawInput);
  const now = new Date();
  const requestId = crypto.randomUUID();

  return db.transaction(async (tx) => {
    // Serialize concurrent bootstrap attempts at the database transaction level.
    await tx.execute(
      sql`SELECT pg_advisory_xact_lock(hashtext(${AKA_LOZI_SLUG}))`,
    );

    const existing = await tx
      .select({ id: businesses.id })
      .from(businesses)
      .where(eq(businesses.slug, AKA_LOZI_SLUG))
      .limit(1);

    if (existing.length > 0) {
      throw new Error(
        `Workspace "${AKA_LOZI_SLUG}" has already been bootstrapped (id: ${existing[0].id}).`,
      );
    }

    const founderIds = founders.map((f) => f.userId);
    const authRows = await tx.execute(
      sql`SELECT id::text AS id FROM auth.users WHERE id IN (${sql.join(
        founderIds.map((id) => sql`${id}::uuid`),
        sql`, `,
      )})`,
    );

    const foundAuthIds = new Set(
      Array.from(authRows as Iterable<{ id: string }>).map((row) => row.id),
    );
    const missingIds = founderIds.filter((id) => !foundAuthIds.has(id));

    if (missingIds.length > 0) {
      throw new Error(
        `Cannot bootstrap: Supabase Auth user(s) not found: ${missingIds.join(", ")}`,
      );
    }

    for (const founder of founders) {
      await tx
        .insert(profiles)
        .values({
          id: founder.userId,
          fullName: founder.fullName,
          phone: founder.phone ?? null,
        })
        .onConflictDoNothing({ target: profiles.id });
    }

    const [business] = await tx
      .insert(businesses)
      .values({
        name: AKA_LOZI_NAME,
        slug: AKA_LOZI_SLUG,
        status: "active",
        createdBy: founders[0].userId,
      })
      .returning();

    await tx.insert(businessSettings).values({
      businessId: business.id,
      currency: "ETB",
      country: "Ethiopia",
      timezone: "Africa/Addis_Ababa",
    });

    const memberRows = founders.map((founder) => ({
      businessId: business.id,
      userId: founder.userId,
      role: "partner" as const,
      ownershipShares: EQUAL_FOUNDER_SHARES,
      status: "active" as const,
      joinedAt: now,
    }));

    const totalShares = memberRows.reduce(
      (sum, row) => sum + row.ownershipShares,
      0,
    );
    if (totalShares !== EXPECTED_TOTAL_FOUNDER_SHARES) {
      throw new Error(
        `Expected total founder shares to be ${EXPECTED_TOTAL_FOUNDER_SHARES}, got ${totalShares}`,
      );
    }

    await tx.insert(businessMembers).values(memberRows);

    await tx.insert(auditLogs).values({
      businessId: business.id,
      actorUserId: null,
      action: "business.bootstrapped",
      entityType: "business",
      entityId: business.id,
      newValues: {
        name: AKA_LOZI_NAME,
        slug: AKA_LOZI_SLUG,
        ownershipModel: "equal_one_third_each",
        sharesPerFounder: EQUAL_FOUNDER_SHARES,
        totalShares,
        founderUserIds: founderIds,
      },
      metadata: { source: "bootstrap" },
      requestId,
    });

    return {
      businessId: business.id,
      slug: business.slug,
      founderCount: founders.length,
      sharesPerFounder: EQUAL_FOUNDER_SHARES,
      totalShares,
    };
  });
}
