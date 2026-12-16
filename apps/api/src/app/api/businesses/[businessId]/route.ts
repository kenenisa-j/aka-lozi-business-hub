import { and, eq } from "drizzle-orm";
import { z } from "zod";
import { db } from "@/db";
import {
  businesses,
  businessMembers,
  businessSettings,
  profiles,
} from "@/db/schema";
import {
  calculateOwnershipPercentage,
  requireActiveMember,
} from "@/lib/auth/authorization";
import { ApiError, jsonError, jsonOk } from "@/lib/auth/http";
import { authenticateRequest } from "@/lib/auth/session";

const paramsSchema = z.object({
  businessId: z.string().uuid("Invalid businessId UUID"),
});

export async function GET(
  request: Request,
  context: { params: Promise<{ businessId: string }> },
) {
  try {
    const { actor } = await authenticateRequest(request);
    const { businessId } = paramsSchema.parse(await context.params);

    const membership = await requireActiveMember(actor, businessId);

    const [business] = await db
      .select()
      .from(businesses)
      .where(eq(businesses.id, businessId))
      .limit(1);

    if (!business) {
      throw new ApiError(404, "BUSINESS_NOT_FOUND", "Business not found");
    }

    const [settings] = await db
      .select()
      .from(businessSettings)
      .where(eq(businessSettings.businessId, businessId))
      .limit(1);

    const members = await db
      .select({
        id: businessMembers.id,
        userId: businessMembers.userId,
        fullName: profiles.fullName,
        role: businessMembers.role,
        ownershipShares: businessMembers.ownershipShares,
        status: businessMembers.status,
        joinedAt: businessMembers.joinedAt,
      })
      .from(businessMembers)
      .innerJoin(profiles, eq(profiles.id, businessMembers.userId))
      .where(
        and(
          eq(businessMembers.businessId, businessId),
          eq(businessMembers.status, "active"),
        ),
      );

    const totalShares = members.reduce((sum, m) => sum + m.ownershipShares, 0);

    return jsonOk({
      business,
      settings: settings ?? null,
      currentMembership: {
        role: membership.role,
        ownershipShares: membership.ownershipShares,
        ownershipPercentage: calculateOwnershipPercentage(
          membership.ownershipShares,
          totalShares,
        ),
      },
      members: members.map((m) => ({
        ...m,
        ownershipPercentage: calculateOwnershipPercentage(
          m.ownershipShares,
          totalShares,
        ),
      })),
    });
  } catch (error) {
    return jsonError(error);
  }
}
