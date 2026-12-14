import { randomUUID } from "node:crypto";
import type { AuthenticatedContext } from "./authorization";

const UUID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export class ApiError extends Error {
  constructor(
    message: string,
    readonly status: number,
  ) {
    super(message);
    this.name = "ApiError";
  }
}

function getSupabaseConfig() {
  const url =
    process.env.SUPABASE_URL ?? process.env.NEXT_PUBLIC_SUPABASE_URL;
  const anonKey =
    process.env.SUPABASE_ANON_KEY ?? process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;

  if (!url || !anonKey) {
    throw new ApiError("Supabase Auth is not configured on the server", 503);
  }

  return { url: url.replace(/\/+$/, ""), anonKey };
}

export async function requireAuthenticatedActor(
  request: Request,
): Promise<AuthenticatedContext> {
  const authorization = request.headers.get("authorization");
  const token = authorization?.match(/^Bearer\s+(\S+)$/i)?.[1];
  if (!token) {
    throw new ApiError("A valid bearer token is required", 401);
  }

  const { url, anonKey } = getSupabaseConfig();
  let response: Response;
  try {
    response = await fetch(`${url}/auth/v1/user`, {
      headers: {
        apikey: anonKey,
        authorization: `Bearer ${token}`,
      },
      cache: "no-store",
    });
  } catch {
    throw new ApiError("Supabase Auth is temporarily unavailable", 503);
  }

  if (response.status === 401 || response.status === 403) {
    throw new ApiError("The bearer token is invalid or expired", 401);
  }
  if (!response.ok) {
    throw new ApiError("Supabase Auth could not verify the request", 503);
  }

  const user: unknown = await response.json().catch(() => null);
  if (
    !user ||
    typeof user !== "object" ||
    !("id" in user) ||
    typeof user.id !== "string" ||
    !UUID_PATTERN.test(user.id)
  ) {
    throw new ApiError("Supabase Auth returned an invalid user identity", 401);
  }

  return { userId: user.id, requestId: randomUUID() };
}
