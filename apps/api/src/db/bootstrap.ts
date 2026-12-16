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
import type { AuthenticatedContext } from "@/lib/auth/authorization";
import { SYSTEM_CHART_OF_ACCOUNTS } from "@/lib/finance/chart-of-accounts";
import {
  auditLogs,
  businesses,
  businessMembers,
  businessSettings,
  chartOfAccounts,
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
 * - Must only be invoked by trusted server code; API callers pass the verified actor context.
 *   The actor may be omitted only by a trusted CLI invocation.
 */
export async function bootstrapAkaLoziWorkspace(
  rawInput: BootstrapFoundersInput,
  actor?: AuthenticatedContext,
) {
  const { founders } = bootstrapFoundersSchema.parse(rawInput);
  const now = new Date();
  const requestId = actor?.requestId ?? crypto.randomUUID();
  const founderIds = founders.map((founder) => founder.userId);

  if (actor && !founderIds.includes(actor.userId)) {
    throw new Error(
      "Forbidden: only a configured founder can bootstrap the workspace",
    );
  }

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
        `Conflict: Workspace "${AKA_LOZI_SLUG}" has already been bootstrapped.`,
      );
    }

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
        "Conflict: All configured founder accounts must exist in Supabase Auth before onboarding.",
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
        .onConflictDoUpdate({
          target: profiles.id,
          set: {
            fullName: founder.fullName,
            phone: founder.phone ?? null,
            updatedAt: now,
          },
        });
    }

    const [business] = await tx
      .insert(businesses)
      .values({
        name: AKA_LOZI_NAME,
        slug: AKA_LOZI_SLUG,
        status: "active",
        createdBy: actor?.userId ?? founders[0].userId,
      })
      .returning();

    await tx
      .insert(chartOfAccounts)
      .values(
        SYSTEM_CHART_OF_ACCOUNTS.map((account) => ({
          businessId: business.id,
          ...account,
          isSystemAccount: true,
        })),
      )
      .onConflictDoNothing({
        target: [chartOfAccounts.businessId, chartOfAccounts.accountCode],
      });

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
      actorUserId: actor?.userId ?? null,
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
