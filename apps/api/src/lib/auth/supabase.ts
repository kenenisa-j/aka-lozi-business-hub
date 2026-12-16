import { validateSupabaseConfig } from "../config/env.ts";
import { ApiError } from "./http.ts";

export interface SupabaseAuthUser {
  id: string;
  email?: string;
  phone?: string;
  user_metadata?: {
    full_name?: string;
    phone?: string;
  };
}

export interface SupabaseAuthSession {
  access_token: string;
  refresh_token: string;
  expires_in: number;
  token_type: string;
  user: SupabaseAuthUser;
}

function getSupabaseAuthConfig() {
  return validateSupabaseConfig(process.env);
}

async function callSupabaseAuth<T>(
  path: string,
  init: RequestInit & { accessToken?: string },
): Promise<T> {
  const { url, anonKey } = getSupabaseAuthConfig();
  const headers = new Headers(init.headers);
  headers.set("apikey", anonKey);
  if (!headers.has("Content-Type") && init.body) {
    headers.set("Content-Type", "application/json");
  }
  if (init.accessToken) {
    headers.set("Authorization", `Bearer ${init.accessToken}`);
  }

  const response = await fetch(`${url}/auth/v1${path}`, {
    ...init,
    headers,
    cache: "no-store",
  });

  const payload = (await response.json().catch(() => null)) as
    | {
        msg?: string;
        message?: string;
        error_description?: string;
        error?: string;
        code?: string;
      }
    | null;

  if (!response.ok) {
    const message =
      payload?.msg ??
      payload?.error_description ??
      payload?.message ??
      payload?.error ??
      "Authentication failed";

    if (response.status === 422 || /already registered/i.test(message)) {
      throw new ApiError(409, "USER_ALREADY_EXISTS", message);
    }
    if (response.status === 401 || response.status === 403) {
      throw new ApiError(401, "INVALID_OR_EXPIRED_TOKEN", message);
    }
    if (response.status === 400) {
      throw new ApiError(400, "AUTH_BAD_REQUEST", message);
    }
    throw new ApiError(502, "AUTH_PROVIDER_ERROR", message);
  }

  return payload as T;
}

export async function signUpWithPassword(input: {
  email: string;
  password: string;
  fullName: string;
  phone?: string;
}) {
  return callSupabaseAuth<{
    user?: SupabaseAuthUser;
    session?: SupabaseAuthSession | null;
  }>("/signup", {
    method: "POST",
    body: JSON.stringify({
      email: input.email,
      password: input.password,
      data: {
        full_name: input.fullName,
        phone: input.phone ?? null,
      },
    }),
  });
}

export async function signInWithPassword(input: {
  email: string;
  password: string;
}) {
  return callSupabaseAuth<SupabaseAuthSession>(
    "/token?grant_type=password",
    {
      method: "POST",
      body: JSON.stringify({
        email: input.email,
        password: input.password,
      }),
    },
  );
}

export async function refreshAuthSession(refreshToken: string) {
  return callSupabaseAuth<SupabaseAuthSession>(
    "/token?grant_type=refresh_token",
    {
      method: "POST",
      body: JSON.stringify({
        refresh_token: refreshToken,
      }),
    },
  );
}

export async function verifyAccessToken(
  accessToken: string,
): Promise<SupabaseAuthUser> {
  const user = await callSupabaseAuth<SupabaseAuthUser>("/user", {
    method: "GET",
    accessToken,
  });

  if (!user?.id) {
    throw new ApiError(401, "INVALID_OR_EXPIRED_TOKEN", "Invalid user session");
  }

  return user;
}

export async function signOutSession(accessToken: string): Promise<void> {
  await callSupabaseAuth<unknown>("/logout", {
    method: "POST",
    accessToken,
  });
}
