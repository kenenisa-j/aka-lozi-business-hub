import { and, eq } from "drizzle-orm";
import { z } from "zod";
import { db } from "@/db";
import { businesses, businessMembers } from "@/db/schema";
import { calculateOwnershipPercentage } from "@/lib/auth/authorization";
import { jsonError, jsonOk, parseAuthJsonBody } from "@/lib/auth/http";
import { ensureUserProfile } from "@/lib/auth/session";
import { signInWithPassword } from "@/lib/auth/supabase";

const loginSchema = z
  .object({
    email: z.string().trim().email(),
    password: z.string().min(1, "Password is required"),
  })
  .strict();

export async function POST(request: Request) {
  try {
    const body = await parseAuthJsonBody(request);
    const input = loginSchema.parse(body);

    const session = await signInWithPassword(input);
    const profile = await ensureUserProfile(session.user);

    const memberships = await db
      .select({
        businessId: businessMembers.businessId,
        businessName: businesses.name,
        businessSlug: businesses.slug,
        role: businessMembers.role,
        ownershipShares: businessMembers.ownershipShares,
        status: businessMembers.status,
      })
      .from(businessMembers)
      .innerJoin(businesses, eq(businesses.id, businessMembers.businessId))
      .where(
        and(
          eq(businessMembers.userId, session.user.id),
          eq(businessMembers.status, "active"),
        ),
      );

    return jsonOk({
      user: {
        id: session.user.id,
        email: session.user.email ?? null,
      },
      profile,
      memberships: memberships.map((m) => ({
        ...m,
        ownershipPercentage: calculateOwnershipPercentage(m.ownershipShares, 3),
      })),
      session: {
        accessToken: session.access_token,
        refreshToken: session.refresh_token,
        expiresIn: session.expires_in,
        tokenType: session.token_type,
      },
    });
  } catch (error) {
    return jsonError(error);
  }
}
