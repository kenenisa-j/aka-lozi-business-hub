import { and, eq } from "drizzle-orm";
import { db } from "@/db";
import { businesses, businessMembers } from "@/db/schema";
import { calculateOwnershipPercentage } from "@/lib/auth/authorization";
import { jsonError, jsonOk } from "@/lib/auth/http";
import { authenticateRequest, ensureUserProfile } from "@/lib/auth/session";

export async function GET(request: Request) {
  try {
    const { authUser } = await authenticateRequest(request);
    const profile = await ensureUserProfile(authUser);

    const memberships = await db
      .select({
        businessId: businessMembers.businessId,
        businessName: businesses.name,
        businessSlug: businesses.slug,
        businessStatus: businesses.status,
        role: businessMembers.role,
        ownershipShares: businessMembers.ownershipShares,
        status: businessMembers.status,
        joinedAt: businessMembers.joinedAt,
      })
      .from(businessMembers)
      .innerJoin(businesses, eq(businesses.id, businessMembers.businessId))
      .where(
        and(
          eq(businessMembers.userId, authUser.id),
          eq(businessMembers.status, "active"),
        ),
      );

    return jsonOk({
      user: {
        id: authUser.id,
        email: authUser.email ?? null,
      },
      profile,
      memberships: memberships.map((m) => ({
        ...m,
        ownershipPercentage: calculateOwnershipPercentage(m.ownershipShares, 3),
      })),
    });
  } catch (error) {
    return jsonError(error);
  }
}
