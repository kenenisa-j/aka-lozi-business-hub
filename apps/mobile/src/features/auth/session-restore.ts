import { ApiClientError } from "@/services/api-client";
import type { AccountSnapshot } from "@/types/api";
import type { AuthApi } from "@/features/auth/auth-api";
import { SessionExpiredError, type SessionManager } from "@/features/auth/session-manager";

export type RestoreOutcome =
  | { kind: "signedOut" }
  | { kind: "signedIn"; account: AccountSnapshot }
  | { kind: "expired"; message: string }
  | { kind: "unavailable"; message: string };

/**
 * Decides the app's starting auth state from persisted credentials.
 *
 * - No stored session                     -> signedOut
 * - Valid (or refreshable) session        -> signedIn (verified via /api/auth/me)
 * - Refresh token expired / revoked       -> expired (credentials cleared)
 * - Network or server unavailable         -> unavailable (credentials kept, retryable)
 *
 * The account is always verified with the server; a stored token alone never
 * unlocks the dashboard.
 */
export async function restoreSession(
  manager: SessionManager,
  api: Pick<AuthApi, "me">,
): Promise<RestoreOutcome> {
  let hasSession: boolean;
  try {
    hasSession = await manager.restore();
  } catch {
    // Unreadable keystore entry (e.g. key invalidated): start clean.
    await manager.clearLocal().catch(() => undefined);
    return { kind: "signedOut" };
  }

  if (!hasSession) {
    return { kind: "signedOut" };
  }

  return loadAccount(manager, api);
}

/** Fetches the current account for an existing in-memory session. */
export async function loadAccount(
  manager: SessionManager,
  api: Pick<AuthApi, "me">,
): Promise<RestoreOutcome> {
  try {
    const account = await manager.withAccessToken((token) => api.me(token));
    return { kind: "signedIn", account };
  } catch (error) {
    if (error instanceof SessionExpiredError) {
      return { kind: "expired", message: error.message };
    }
    return { kind: "unavailable", message: describeUnavailable(error) };
  }
}

function describeUnavailable(error: unknown): string {
  if (error instanceof ApiClientError) {
    if (error.isConnectivityError) {
      return "You appear to be offline or the AKA LOZI server is unreachable.";
    }
    if (error.code === "RATE_LIMITED") {
      return error.message;
    }
    if (error.status !== null && error.status >= 500) {
      return "The AKA LOZI server is temporarily unavailable.";
    }
    return error.message;
  }
  return "Your session could not be verified right now.";
}
