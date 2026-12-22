import { useEffect, useMemo, useState } from "react";
import { ApiClientError } from "@/services/api-client";
import { useAuth } from "@/features/auth/AuthProvider";
import { SessionExpiredError } from "@/features/auth/session-manager";
import { peekCachedResponse, readCachedResponse } from "@/offline/cache";

export type ResourceState<T> =
  | { status: "loading" }
  /**
   * `savedAt` is set when `data` is the copy saved on this phone (shown
   * instantly, or because AKA LOZI can't be reached); null when fresh.
   */
  | { status: "ready"; data: T; savedAt?: number | null }
  /** The backend denied access for this role/permission (HTTP 403). */
  | { status: "forbidden"; message: string }
  | { status: "error"; message: string };

interface Settled<T> {
  key: string;
  state: ResourceState<T>;
}

export function describeResourceError(error: unknown): ResourceState<never> {
  if (error instanceof ApiClientError && error.status === 403) {
    return {
      status: "forbidden",
      message: "Not available for your role in this business.",
    };
  }
  if (error instanceof SessionExpiredError) {
    return { status: "error", message: error.message };
  }
  if (error instanceof ApiClientError) {
    if (error.isConnectivityError) {
      return {
        status: "error",
        message: "You're offline and this hasn't been saved on your phone yet. Connect once to load it.",
      };
    }
    if (error.status !== null && error.status >= 500) {
      return { status: "error", message: "AKA LOZI had a problem loading this. Please try again." };
    }
    return { status: "error", message: error.message };
  }
  if (error instanceof Error && error.name === "InvalidPayloadError") {
    return { status: "error", message: error.message };
  }
  return { status: "error", message: "Something went wrong loading this section." };
}

function parseSaved<T>(
  parse: (payload: unknown) => T,
  payload: unknown,
  savedAt: number,
): ResourceState<T> | null {
  try {
    return { status: "ready", data: parse(payload), savedAt };
  } catch {
    // A saved copy from an older app version that no longer parses: ignore it.
    return null;
  }
}

/**
 * Loads an authenticated business-scoped resource, offline-first:
 *
 * 1. The copy saved on this phone (if any) is shown immediately.
 * 2. The server is asked for the latest version in the background; the result
 *    replaces the saved copy and is saved for next time.
 * 3. If AKA LOZI can't be reached, the saved copy stays on screen.
 *
 * `path` null means "don't load" (e.g. not applicable to this role). Bump
 * `reloadToken` to refetch; previous data stays visible while reloading.
 */
export function useBusinessResource<T>(
  path: string | null,
  parse: (payload: unknown) => T,
  reloadToken: number,
): { state: ResourceState<T>; isRefreshing: boolean } {
  const { cachedRequest, state: authState } = useAuth();
  const userId = authState.status === "signedIn" ? authState.account.user.id : null;
  const [settled, setSettled] = useState<Settled<T> | null>(null);
  const [saved, setSaved] = useState<{ path: string; state: ResourceState<T> } | null>(null);
  const requestKey = path ? `${path}#${reloadToken}` : null;

  // 1. Saved copy (synchronous mirror first, then disk).
  useEffect(() => {
    if (!path || !userId) return undefined;
    let active = true;
    // Already in memory: read synchronously during render (see mirrorState).
    if (peekCachedResponse(userId, path)) return undefined;
    void readCachedResponse(userId, path).then((entry) => {
      if (!active || !entry) return;
      const state = parseSaved(parse, entry.payload, entry.fetchedAt);
      if (state) setSaved({ path, state });
    });
    return () => {
      active = false;
    };
    // `parse` is expected to be a stable module-level function.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [path, userId]);

  // 2. Latest from the server (falls back to the saved copy when unreachable).
  useEffect(() => {
    if (!path || !requestKey) {
      return;
    }
    let active = true;
    cachedRequest(path)
      .then(({ payload, savedAt }) => {
        if (active) {
          setSettled({
            key: requestKey,
            state: { status: "ready", data: parse(payload), savedAt },
          });
        }
      })
      .catch((error: unknown) => {
        if (active) {
          setSettled({ key: requestKey, state: describeResourceError(error) });
        }
      });
    return () => {
      active = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [path, requestKey, cachedRequest]);

  // The in-memory copy is stable per saved entry, so parse it once per entry.
  const mirror = path && userId ? peekCachedResponse(userId, path) : null;
  const mirrorState = useMemo(
    () => (mirror ? parseSaved(parse, mirror.payload, mirror.fetchedAt) : null),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [mirror],
  );

  if (!path) {
    return { state: { status: "loading" }, isRefreshing: false };
  }
  const samePath = settled?.key.startsWith(`${path}#`) ?? false;
  const savedState = mirrorState ?? (saved?.path === path ? saved.state : null);
  if (!settled || !samePath) {
    // Nothing from the server yet: show the saved copy if there is one. The
    // background refresh is silent (no pull-to-refresh spinner on every open).
    return savedState
      ? { state: savedState, isRefreshing: false }
      : { state: { status: "loading" }, isRefreshing: false };
  }
  // A failed refresh never hides data the user could already see.
  if (settled.state.status === "error" && savedState) {
    return { state: savedState, isRefreshing: false };
  }
  return { state: settled.state, isRefreshing: settled.key !== requestKey };
}
