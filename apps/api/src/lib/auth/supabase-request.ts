import { randomUUID } from "node:crypto";
import type { AuthenticatedContext } from "./authorization.ts";
import { ApiError as HttpApiError } from "./errors.ts";
import { verifyAccessToken } from "./supabase.ts";

const UUID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export class ApiError extends Error {
  readonly status: number;

  constructor(message: string, status: number) {
    super(message);
    this.name = "ApiError";
    this.status = status;
  }
}

/**
 * Canonical server-side bearer authentication for `/api/v1/*` routes.
 * Delegates token verification to `verifyAccessToken` in `./supabase` so all
 * routes share one Supabase Auth verification path.
 */
export async function requireAuthenticatedActor(
  request: Request,
): Promise<AuthenticatedContext> {
  const authorization = request.headers.get("authorization");
  const token = authorization?.match(/^Bearer\s+(\S+)$/i)?.[1];
  if (!token) {
    throw new ApiError("A valid bearer token is required", 401);
  }

  let user;
  try {
    user = await verifyAccessToken(token);
  } catch (error) {
    if (error instanceof HttpApiError) {
      throw new ApiError(error.message, error.status);
    }
    throw new ApiError("Supabase Auth is temporarily unavailable", 503);
  }

  if (!UUID_PATTERN.test(user.id)) {
    throw new ApiError("Supabase Auth returned an invalid user identity", 401);
  }

  return { userId: user.id, requestId: randomUUID() };
}
