import { ApiClientError } from "@/services/api-client";
import { SessionManager } from "@/features/auth/session-manager";
import { restoreSession } from "@/features/auth/session-restore";
import type { StoredSession, TokenStorage } from "@/features/auth/token-storage";
import type { AccountSnapshot, SessionTokensPayload } from "@/types/api";

/**
 * Session restoration scenarios required for M2. All dependencies are fakes.
 */

const NOW = 1_800_000_000_000;

const account: AccountSnapshot = {
  user: { id: "u1", email: "founder@example.com" },
  profile: { id: "u1", fullName: "Founder One", phone: null, avatarUrl: null },
  memberships: [],
};

function build(initial: StoredSession | null, loadFails = false) {
  let value = initial;
  const storage: TokenStorage = {
    load: jest.fn(async () => {
      if (loadFails) throw new Error("keystore unavailable");
      return value;
    }),
    save: jest.fn(async (s: StoredSession) => {
      value = s;
    }),
    clear: jest.fn(async () => {
      value = null;
    }),
  };
  const api = {
    refresh: jest.fn<Promise<SessionTokensPayload>, [string]>(),
    logout: jest.fn<Promise<void>, [string]>(),
    me: jest.fn<Promise<AccountSnapshot>, [string]>(),
  };
  const manager = new SessionManager({ storage, api, now: () => NOW });
  return { manager, api, storage, stored: () => value };
}

const session = (expiresAt: number): StoredSession => ({
  accessToken: "access-1",
  refreshToken: "refresh-1",
  expiresAt,
  tokenType: "bearer",
});

describe("restoreSession", () => {
  it("first launch with no session -> signedOut, no network call", async () => {
    const { manager, api } = build(null);
    await expect(restoreSession(manager, api)).resolves.toEqual({ kind: "signedOut" });
    expect(api.me).not.toHaveBeenCalled();
  });

  it("existing valid session -> signedIn, verified with /me", async () => {
    const { manager, api } = build(session(NOW + 3_600_000));
    api.me.mockResolvedValue(account);
    await expect(restoreSession(manager, api)).resolves.toEqual({
      kind: "signedIn",
      account,
    });
    expect(api.me).toHaveBeenCalledWith("access-1");
    expect(api.refresh).not.toHaveBeenCalled();
  });

  it("expired access token with a valid refresh session -> refreshed, then signedIn", async () => {
    const { manager, api, stored } = build(session(NOW - 1));
    api.refresh.mockResolvedValue({
      accessToken: "access-2",
      refreshToken: "refresh-2",
      expiresIn: 3600,
      tokenType: "bearer",
    });
    api.me.mockResolvedValue(account);

    const outcome = await restoreSession(manager, api);
    expect(outcome.kind).toBe("signedIn");
    expect(api.me).toHaveBeenCalledWith("access-2");
    expect(stored()?.refreshToken).toBe("refresh-2");
  });

  it("expired/revoked refresh session -> expired, credentials cleared", async () => {
    const { manager, api, stored } = build(session(NOW - 1));
    api.refresh.mockRejectedValue(
      new ApiClientError("Invalid Refresh Token", "AUTH_BAD_REQUEST", 400),
    );

    const outcome = await restoreSession(manager, api);
    expect(outcome.kind).toBe("expired");
    expect(stored()).toBeNull();
    expect(api.me).not.toHaveBeenCalled();
  });

  it("access token revoked server-side -> expired after one refresh attempt", async () => {
    const { manager, api, stored } = build(session(NOW + 3_600_000));
    api.me.mockRejectedValue(
      new ApiClientError("Invalid user session", "INVALID_OR_EXPIRED_TOKEN", 401),
    );
    api.refresh.mockRejectedValue(
      new ApiClientError("Invalid Refresh Token", "AUTH_BAD_REQUEST", 400),
    );

    const outcome = await restoreSession(manager, api);
    expect(outcome.kind).toBe("expired");
    expect(api.refresh).toHaveBeenCalledTimes(1);
    expect(stored()).toBeNull();
  });

  it("network unavailable -> unavailable, credentials kept for retry", async () => {
    const { manager, api, stored } = build(session(NOW + 3_600_000));
    api.me.mockRejectedValue(new ApiClientError("offline", "NETWORK_ERROR", null));

    const outcome = await restoreSession(manager, api);
    expect(outcome.kind).toBe("unavailable");
    expect(stored()).not.toBeNull();
  });

  it("network unavailable while refreshing -> unavailable, credentials kept", async () => {
    const { manager, api, stored } = build(session(NOW - 1));
    api.refresh.mockRejectedValue(new ApiClientError("timeout", "REQUEST_TIMEOUT", null));

    const outcome = await restoreSession(manager, api);
    expect(outcome.kind).toBe("unavailable");
    expect(stored()?.refreshToken).toBe("refresh-1");
  });

  it("server error -> unavailable (not signed out)", async () => {
    const { manager, api } = build(session(NOW + 3_600_000));
    api.me.mockRejectedValue(new ApiClientError("boom", "INTERNAL_ERROR", 500));
    await expect(restoreSession(manager, api)).resolves.toMatchObject({
      kind: "unavailable",
    });
  });

  it("unreadable secure storage -> signedOut with storage cleared", async () => {
    const { manager, api, storage } = build(null, true);
    await expect(restoreSession(manager, api)).resolves.toEqual({ kind: "signedOut" });
    expect(storage.clear).toHaveBeenCalled();
  });
});
