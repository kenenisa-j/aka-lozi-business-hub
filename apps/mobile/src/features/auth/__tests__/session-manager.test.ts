import { ApiClientError } from "@/services/api-client";
import {
  REFRESH_MARGIN_MS,
  SessionExpiredError,
  SessionManager,
  isDefinitiveRefreshFailure,
} from "@/features/auth/session-manager";
import type { StoredSession, TokenStorage } from "@/features/auth/token-storage";
import type { SessionTokensPayload } from "@/types/api";

/**
 * Session lifecycle tests: token refresh, single-flight refresh, revocation,
 * logout and race conditions. Storage, auth API and clock are in-memory fakes;
 * nothing touches the network or any database.
 */

const NOW = 1_800_000_000_000;

function memoryStorage(initial: StoredSession | null = null) {
  let value = initial;
  const storage: TokenStorage & { current: () => StoredSession | null } = {
    load: jest.fn(async () => value),
    save: jest.fn(async (s: StoredSession) => {
      value = s;
    }),
    clear: jest.fn(async () => {
      value = null;
    }),
    current: () => value,
  };
  return storage;
}

function stored(overrides: Partial<StoredSession> = {}): StoredSession {
  return {
    accessToken: "access-1",
    refreshToken: "refresh-1",
    expiresAt: NOW + 3_600_000,
    tokenType: "bearer",
    ...overrides,
  };
}

function issued(n: number, expiresIn = 3600): SessionTokensPayload {
  return {
    accessToken: `access-${n}`,
    refreshToken: `refresh-${n}`,
    expiresIn,
    tokenType: "bearer",
  };
}

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (error: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

function setup(initial: StoredSession | null) {
  const storage = memoryStorage(initial);
  const api = {
    refresh: jest.fn<Promise<SessionTokensPayload>, [string]>(),
    logout: jest.fn<Promise<void>, [string]>().mockResolvedValue(undefined),
  };
  const request = jest.fn();
  const manager = new SessionManager({
    storage,
    api,
    now: () => NOW,
    request: request as never,
  });
  const ended = jest.fn();
  manager.onSessionEnded(ended);
  return { storage, api, request, manager, ended };
}

const unauthorized = () =>
  new ApiClientError("Invalid user session", "INVALID_OR_EXPIRED_TOKEN", 401);
const invalidRefresh = () =>
  new ApiClientError("Invalid Refresh Token: Already Used", "AUTH_BAD_REQUEST", 400);
const offline = () => new ApiClientError("offline", "NETWORK_ERROR", null);

describe("restore", () => {
  it("reports no session on first launch", async () => {
    const { manager } = setup(null);
    await expect(manager.restore()).resolves.toBe(false);
    expect(manager.hasSession()).toBe(false);
  });

  it("loads an existing session without contacting the server", async () => {
    const { manager, api } = setup(stored());
    await expect(manager.restore()).resolves.toBe(true);
    await expect(manager.getAccessToken()).resolves.toBe("access-1");
    expect(api.refresh).not.toHaveBeenCalled();
  });
});

describe("token refresh", () => {
  it("refreshes an access token that is about to expire and persists the rotated tokens", async () => {
    const { manager, api, storage } = setup(
      stored({ expiresAt: NOW + REFRESH_MARGIN_MS - 1 }),
    );
    api.refresh.mockResolvedValue(issued(2));
    await manager.restore();

    await expect(manager.getAccessToken()).resolves.toBe("access-2");
    expect(api.refresh).toHaveBeenCalledWith("refresh-1");
    expect(storage.current()).toEqual({
      accessToken: "access-2",
      refreshToken: "refresh-2",
      expiresAt: NOW + 3_600_000,
      tokenType: "bearer",
    });
  });

  it("runs a single refresh for concurrent callers (no conflicting rotations)", async () => {
    const { manager, api } = setup(stored({ expiresAt: NOW - 1 }));
    const pending = deferred<SessionTokensPayload>();
    api.refresh.mockReturnValue(pending.promise);
    await manager.restore();

    const calls = [manager.getAccessToken(), manager.getAccessToken(), manager.getAccessToken()];
    pending.resolve(issued(2));

    await expect(Promise.all(calls)).resolves.toEqual(["access-2", "access-2", "access-2"]);
    expect(api.refresh).toHaveBeenCalledTimes(1);
  });

  it("clears credentials and notifies when the refresh token is invalid/revoked", async () => {
    const { manager, api, storage, ended } = setup(stored({ expiresAt: NOW - 1 }));
    api.refresh.mockRejectedValue(invalidRefresh());
    await manager.restore();

    await expect(manager.getAccessToken()).rejects.toBeInstanceOf(SessionExpiredError);
    expect(storage.current()).toBeNull();
    expect(manager.hasSession()).toBe(false);
    expect(ended).toHaveBeenCalledWith("expired");
  });

  it("keeps credentials when the refresh fails because of the network", async () => {
    const { manager, api, storage, ended } = setup(stored({ expiresAt: NOW - 1 }));
    api.refresh.mockRejectedValue(offline());
    await manager.restore();

    await expect(manager.getAccessToken()).rejects.toMatchObject({ code: "NETWORK_ERROR" });
    expect(storage.current()).not.toBeNull();
    expect(manager.hasSession()).toBe(true);
    expect(ended).not.toHaveBeenCalled();
  });

  it("classifies definitive vs transient refresh failures", () => {
    expect(isDefinitiveRefreshFailure(invalidRefresh())).toBe(true);
    expect(isDefinitiveRefreshFailure(unauthorized())).toBe(true);
    expect(isDefinitiveRefreshFailure(offline())).toBe(false);
    expect(
      isDefinitiveRefreshFailure(new ApiClientError("x", "AUTH_PROVIDER_ERROR", 502)),
    ).toBe(false);
    expect(isDefinitiveRefreshFailure(new ApiClientError("x", "RATE_LIMITED", 429))).toBe(false);
  });
});

describe("authorized requests", () => {
  it("refreshes once and retries after a 401", async () => {
    const { manager, api, request } = setup(stored());
    await manager.restore();
    api.refresh.mockResolvedValue(issued(2));
    request.mockRejectedValueOnce(unauthorized()).mockResolvedValueOnce({ ok: 1 });

    await expect(manager.authorizedRequest("/api/v1/x")).resolves.toEqual({ ok: 1 });
    expect(request.mock.calls.map((c) => c[1].accessToken)).toEqual(["access-1", "access-2"]);
    expect(api.refresh).toHaveBeenCalledTimes(1);
  });

  it("ends the session as revoked if the refreshed token is also rejected", async () => {
    const { manager, api, request, storage, ended } = setup(stored());
    await manager.restore();
    api.refresh.mockResolvedValue(issued(2));
    request.mockRejectedValue(unauthorized());

    await expect(manager.authorizedRequest("/api/v1/x")).rejects.toBeInstanceOf(
      SessionExpiredError,
    );
    expect(storage.current()).toBeNull();
    expect(ended).toHaveBeenCalledWith("revoked");
  });

  it("does not refresh or sign out on non-auth errors (e.g. 403)", async () => {
    const { manager, api, request, ended } = setup(stored());
    await manager.restore();
    request.mockRejectedValue(new ApiClientError("Forbidden", "FORBIDDEN", 403));

    await expect(manager.authorizedRequest("/api/v1/x")).rejects.toMatchObject({ status: 403 });
    expect(api.refresh).not.toHaveBeenCalled();
    expect(ended).not.toHaveBeenCalled();
    expect(manager.hasSession()).toBe(true);
  });

  it("concurrent 401s share one refresh", async () => {
    const { manager, api, request } = setup(stored());
    await manager.restore();
    const pending = deferred<SessionTokensPayload>();
    api.refresh.mockReturnValue(pending.promise);
    request.mockImplementation(async (_path: string, opts: { accessToken: string }) => {
      if (opts.accessToken === "access-1") throw unauthorized();
      return opts.accessToken;
    });

    const results = Promise.all([
      manager.authorizedRequest("/a"),
      manager.authorizedRequest("/b"),
    ]);
    await new Promise((r) => setTimeout(r, 0));
    pending.resolve(issued(2));

    await expect(results).resolves.toEqual(["access-2", "access-2"]);
    expect(api.refresh).toHaveBeenCalledTimes(1);
  });

  it("rejects immediately when there is no session", async () => {
    const { manager, request } = setup(null);
    await manager.restore();
    await expect(manager.authorizedRequest("/x")).rejects.toBeInstanceOf(SessionExpiredError);
    expect(request).not.toHaveBeenCalled();
  });
});

describe("login and logout", () => {
  it("establish() persists the issued session", async () => {
    const { manager, storage } = setup(null);
    await manager.establish(issued(7));
    expect(storage.current()?.accessToken).toBe("access-7");
    await expect(manager.getAccessToken()).resolves.toBe("access-7");
  });

  it("signOut clears local credentials and revokes the session on the server", async () => {
    const { manager, api, storage } = setup(stored());
    await manager.restore();

    const { localCleared, serverRevoked } = manager.signOut();
    await localCleared;
    expect(storage.current()).toBeNull();
    expect(manager.hasSession()).toBe(false);
    await expect(serverRevoked).resolves.toBe(true);
    expect(api.logout).toHaveBeenCalledWith("access-1");
  });

  it("signOut still clears local credentials when the server is unreachable", async () => {
    const { manager, api, storage } = setup(stored());
    api.logout.mockRejectedValue(offline());
    await manager.restore();

    const { localCleared, serverRevoked } = manager.signOut();
    await localCleared;
    await expect(serverRevoked).resolves.toBe(false);
    expect(storage.current()).toBeNull();
  });

  it("signOut refreshes an expired access token only to revoke the session", async () => {
    const { manager, api } = setup(stored({ expiresAt: NOW - 1 }));
    api.refresh.mockResolvedValue(issued(9));
    await manager.restore();

    const { serverRevoked } = manager.signOut();
    await expect(serverRevoked).resolves.toBe(true);
    expect(api.logout).toHaveBeenCalledWith("access-9");
  });

  it("a refresh that completes after sign-out never re-saves tokens", async () => {
    const { manager, api, storage } = setup(stored({ expiresAt: NOW - 1 }));
    const pending = deferred<SessionTokensPayload>();
    api.refresh.mockReturnValue(pending.promise);
    await manager.restore();

    const inFlight = manager.getAccessToken();
    const { localCleared } = manager.signOut();
    await localCleared;
    pending.resolve(issued(2));

    await expect(inFlight).rejects.toBeInstanceOf(SessionExpiredError);
    expect(storage.current()).toBeNull();
    expect(manager.hasSession()).toBe(false);
  });

  it("a stale refresh does not overwrite a newer login", async () => {
    const { manager, api, storage } = setup(stored({ expiresAt: NOW - 1 }));
    const pending = deferred<SessionTokensPayload>();
    api.refresh.mockReturnValue(pending.promise);
    await manager.restore();

    const inFlight = manager.getAccessToken();
    await manager.establish(issued(5));
    pending.resolve(issued(2));

    await expect(inFlight).resolves.toBe("access-5");
    expect(storage.current()?.accessToken).toBe("access-5");
  });
});
