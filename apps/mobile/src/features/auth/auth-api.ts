import { apiRequest, unwrapOkEnvelope } from "@/services/api-client";
import type {
  AccountSnapshot,
  RegisterResult,
  SessionTokensPayload,
} from "@/types/api";
import {
  parseAccountSnapshot,
  parseLoginSession,
  parseRefreshSession,
  parseRegisterResult,
} from "@/features/auth/contracts";

/**
 * Thin wrappers over the existing backend auth routes
 * (apps/api/src/app/api/auth/*). The mobile app never talks to Supabase directly.
 */

export interface RegisterInput {
  email: string;
  password: string;
  fullName: string;
  phone?: string;
}

export interface AuthApi {
  login(email: string, password: string): Promise<SessionTokensPayload>;
  register(input: RegisterInput): Promise<RegisterResult>;
  refresh(refreshToken: string): Promise<SessionTokensPayload>;
  logout(accessToken: string): Promise<void>;
  me(accessToken: string): Promise<AccountSnapshot>;
}

export const authApi: AuthApi = {
  async login(email, password) {
    const payload = await apiRequest("/api/auth/login", {
      method: "POST",
      body: { email, password },
    });
    return parseLoginSession(unwrapOkEnvelope(payload));
  },

  async register(input) {
    // The backend schema is strict: omit `phone` entirely when not provided.
    const body: RegisterInput = {
      email: input.email,
      password: input.password,
      fullName: input.fullName,
      ...(input.phone ? { phone: input.phone } : {}),
    };
    const payload = await apiRequest("/api/auth/register", {
      method: "POST",
      body,
    });
    return parseRegisterResult(unwrapOkEnvelope(payload));
  },

  async refresh(refreshToken) {
    const payload = await apiRequest("/api/auth/refresh", {
      method: "POST",
      body: { refreshToken },
    });
    return parseRefreshSession(unwrapOkEnvelope(payload));
  },

  async logout(accessToken) {
    await apiRequest("/api/auth/logout", {
      method: "POST",
      accessToken,
      timeoutMs: 8_000,
    });
  },

  async me(accessToken) {
    const payload = await apiRequest("/api/auth/me", { accessToken });
    return parseAccountSnapshot(unwrapOkEnvelope(payload));
  },
};
