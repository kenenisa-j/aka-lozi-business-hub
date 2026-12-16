import crypto from "node:crypto";
import { eq } from "drizzle-orm";
import { db } from "@/db";
import { profiles } from "@/db/schema";
import type { AuthenticatedContext } from "./authorization";
import { ApiError } from "./http";
import { type SupabaseAuthUser, verifyAccessToken } from "./supabase";

export interface AuthenticatedRequestResult {
  actor: AuthenticatedContext;
  accessToken: string;
  authUser: SupabaseAuthUser;
}

export function extractBearerToken(
  authorizationHeader: string | null,
): string {
  if (!authorizationHeader) {
    throw new ApiError(
      401,
      "MISSING_AUTH_HEADER",
      "Authorization Bearer token is required",
    );
  }

  const match = /^Bearer\s+(\S+)$/i.exec(authorizationHeader.trim());
  if (!match || !match[1]) {
    throw new ApiError(
      401,
      "INVALID_AUTH_HEADER",
      "Authorization header must use Bearer <token> format",
    );
  }

  return match[1];
}

/**
 * Verifies the incoming Bearer token with Supabase Auth and derives `actor.userId`
 * strictly from the verified server-side user object.
 */
export async function authenticateRequest(
  request: Request,
): Promise<AuthenticatedRequestResult> {
  const accessToken = extractBearerToken(request.headers.get("authorization"));
  const authUser = await verifyAccessToken(accessToken);

  return {
    actor: {
      userId: authUser.id,
      requestId: crypto.randomUUID(),
    },
    accessToken,
    authUser,
  };
}

/**
 * Ensures a `profiles` row exists for the verified Supabase Auth user.
 * Creates one if missing without overwriting existing profile edits.
 */
export async function ensureUserProfile(authUser: SupabaseAuthUser) {
  const existing = await db
    .select()
    .from(profiles)
    .where(eq(profiles.id, authUser.id))
    .limit(1);

  if (existing.length > 0) {
    return existing[0];
  }

  const fallbackName =
    authUser.user_metadata?.full_name?.trim() ||
    authUser.email?.split("@")[0] ||
    "AKA LOZI User";

  const [created] = await db
    .insert(profiles)
    .values({
      id: authUser.id,
      fullName: fallbackName,
      phone: authUser.user_metadata?.phone ?? authUser.phone ?? null,
    })
    .onConflictDoNothing({ target: profiles.id })
    .returning();

  if (created) {
    return created;
  }

  const [refetched] = await db
    .select()
    .from(profiles)
    .where(eq(profiles.id, authUser.id))
    .limit(1);

  if (!refetched) {
    throw new ApiError(500, "PROFILE_SYNC_FAILED", "Could not sync user profile");
  }

  return refetched;
}
