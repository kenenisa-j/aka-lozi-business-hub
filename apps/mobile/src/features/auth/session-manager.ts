import { ApiClientError, apiRequest, type RequestOptions } from "@/services/api-client";
import type { SessionTokensPayload } from "@/types/api";
import type { AuthApi } from "@/features/auth/auth-api";
import type { StoredSession, TokenStorage } from "@/features/auth/token-storage";

/** Refresh the access token when it expires within this window. */
export const REFRESH_MARGIN_MS = 60_000;

export type SessionEndReason = "expired" | "revoked";

/** The stored session can no longer be used; the user must sign in again. */
export class SessionExpiredError extends ApiClientError {
  constructor(message = "Your session has expired. Please sign in again.") {
    super(message, "SESSION_EXPIRED", 401);
    this.name = "SessionExpiredError";
  }
}

/**
 * Whether a failed refresh means the refresh token is unusable (vs. a transient
 * failure). Verified against the backend: an invalid/revoked/reused Supabase
 * refresh token surfaces as 400 AUTH_BAD_REQUEST (Supabase `invalid_grant`), and
 * 401/403 from Supabase surface as 401 INVALID_OR_EXPIRED_TOKEN.
 */
export function isDefinitiveRefreshFailure(error: unknown): boolean {
  if (!(error instanceof ApiClientError)) {
    return false;
  }
  if (error.status === 401) {
    return true;
  }
  return (
    error.status === 400 &&
    (error.code === "AUTH_BAD_REQUEST" || error.code === "VALIDATION_ERROR")
  );
}

export function toStoredSession(
  tokens: SessionTokensPayload,
  nowMs: number,
): StoredSession {
  return {
    accessToken: tokens.accessToken,
    refreshToken: tokens.refreshToken,
    expiresAt: nowMs + tokens.expiresIn * 1000,
    tokenType: tokens.tokenType,
  };
}

export interface SessionManagerDeps {
  storage: TokenStorage;
  api: Pick<AuthApi, "refresh" | "logout">;
  now?: () => number;
  request?: typeof apiRequest;
}

export interface SignOutResult {
  /** Resolves once local credentials are wiped from memory and secure storage. */
  localCleared: Promise<void>;
  /** Resolves true if the backend confirmed the session was revoked. */
  serverRevoked: Promise<boolean>;
}

/**
 * Owns the session tokens for the app.
 *
 * Concurrency guarantees:
 * - At most one refresh request runs at a time; concurrent callers share it.
 *   (Supabase rotates refresh tokens, so parallel refreshes would invalidate
 *   each other.)
 * - Every storage write/clear runs through one serial queue, and each session
 *   change bumps `generation`. A refresh that completes after sign-out or after a
 *   new sign-in is discarded instead of resurrecting stale credentials.
 */
export class SessionManager {
  private session: StoredSession | null = null;
  private generation = 0;
  private refreshInFlight: Promise<StoredSession> | null = null;
  private storageQueue: Promise<unknown> = Promise.resolve();
  private readonly listeners = new Set<(reason: SessionEndReason) => void>();
  private readonly now: () => number;
  private readonly request: typeof apiRequest;

  constructor(private readonly deps: SessionManagerDeps) {
    this.now = deps.now ?? Date.now;
    this.request = deps.request ?? apiRequest;
  }

  /** Subscribe to sessions ending involuntarily (expired or revoked). */
  onSessionEnded(listener: (reason: SessionEndReason) => void): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  hasSession(): boolean {
    return this.session !== null;
  }

  /** Loads persisted credentials into memory. Returns whether a session exists. */
  async restore(): Promise<boolean> {
    const generation = ++this.generation;
    const stored = await this.enqueue(() => this.deps.storage.load());
    if (generation === this.generation) {
      this.session = stored;
    }
    return this.session !== null;
  }

  /** Persists a freshly issued session (login or registration). */
  async establish(tokens: SessionTokensPayload): Promise<void> {
    const next = toStoredSession(tokens, this.now());
    const generation = ++this.generation;
    this.refreshInFlight = null;
    await this.enqueue(async () => {
      if (generation !== this.generation) {
        return;
      }
      await this.deps.storage.save(next);
      this.session = next;
    });
  }

  /** Returns a valid access token, refreshing first if it is about to expire. */
  async getAccessToken(): Promise<string> {
    const current = this.session;
    if (!current) {
      throw new SessionExpiredError();
    }
    if (current.expiresAt - this.now() > REFRESH_MARGIN_MS) {
      return current.accessToken;
    }
    return (await this.refresh()).accessToken;
  }

  /** Exchanges the refresh token for new tokens. Concurrent calls share one request. */
  refresh(): Promise<StoredSession> {
    if (this.refreshInFlight) {
      return this.refreshInFlight;
    }
    const current = this.session;
    if (!current) {
      return Promise.reject(new SessionExpiredError());
    }

    const generation = this.generation;
    const task = this.runRefresh(current, generation);
    this.refreshInFlight = task;
    const reset = () => {
      if (this.refreshInFlight === task) {
        this.refreshInFlight = null;
      }
    };
    void task.then(reset, reset);
    return task;
  }

  private async runRefresh(
    current: StoredSession,
    generation: number,
  ): Promise<StoredSession> {
    let tokens: SessionTokensPayload;
    try {
      tokens = await this.deps.api.refresh(current.refreshToken);
    } catch (error) {
      if (generation !== this.generation) {
        return this.currentOrExpired();
      }
      if (isDefinitiveRefreshFailure(error)) {
        await this.endSession("expired");
        throw new SessionExpiredError();
      }
      // Network/server problems: keep the credentials so the user can retry.
      throw error;
    }

    const next = toStoredSession(tokens, this.now());
    return this.enqueue(async () => {
      if (generation !== this.generation) {
        // Signed out or replaced while refreshing: never persist stale tokens.
        return this.currentOrExpired();
      }
      await this.deps.storage.save(next);
      this.session = next;
      return next;
    });
  }

  private currentOrExpired(): StoredSession {
    if (this.session) {
      return this.session;
    }
    throw new SessionExpiredError();
  }

  /**
   * Runs `operation` with a valid access token. On a 401 it refreshes once and
   * retries; a second 401 ends the session (revoked).
   */
  async withAccessToken<T>(operation: (accessToken: string) => Promise<T>): Promise<T> {
    const token = await this.getAccessToken();
    try {
      return await operation(token);
    } catch (error) {
      if (!(error instanceof ApiClientError) || error.status !== 401) {
        throw error;
      }
    }

    // The token was rejected. If another caller already rotated it, use that;
    // otherwise refresh (shared with any concurrent refresh).
    const latest = this.session;
    const retryToken =
      latest && latest.accessToken !== token
        ? latest.accessToken
        : (await this.refresh()).accessToken;

    try {
      return await operation(retryToken);
    } catch (error) {
      if (error instanceof ApiClientError && error.status === 401) {
        await this.endSession("revoked");
        throw new SessionExpiredError(
          "Your session is no longer valid. Please sign in again.",
        );
      }
      throw error;
    }
  }

  /** Authenticated JSON request against the backend. */
  authorizedRequest<T = unknown>(
    path: string,
    options: Omit<RequestOptions, "accessToken"> = {},
  ): Promise<T> {
    return this.withAccessToken((accessToken) =>
      this.request<T>(path, { ...options, accessToken }),
    );
  }

  /**
   * Signs out: wipes local credentials first (always succeeds locally), then
   * asks the backend to revoke the session on a best-effort basis.
   */
  signOut(): SignOutResult {
    const previous = this.session;
    const localCleared = this.clearLocal();

    const serverRevoked = (async () => {
      if (!previous) {
        return false;
      }
      try {
        let accessToken = previous.accessToken;
        if (previous.expiresAt - this.now() <= 0) {
          // An expired access token cannot call /logout; mint one just for revocation.
          accessToken = (await this.deps.api.refresh(previous.refreshToken)).accessToken;
        }
        await this.deps.api.logout(accessToken);
        return true;
      } catch {
        return false;
      }
    })();

    return { localCleared, serverRevoked };
  }

  /** Forgets the session in memory and secure storage without contacting the server. */
  clearLocal(): Promise<void> {
    ++this.generation;
    this.session = null;
    this.refreshInFlight = null;
    return this.enqueue(() => this.deps.storage.clear());
  }

  private async endSession(reason: SessionEndReason): Promise<void> {
    await this.clearLocal();
    for (const listener of [...this.listeners]) {
      listener(reason);
    }
  }

  private enqueue<T>(operation: () => Promise<T>): Promise<T> {
    const run = this.storageQueue.then(operation, operation);
    this.storageQueue = run.catch(() => undefined);
    return run;
  }
}
