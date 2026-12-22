import { useEffect, useMemo } from "react";
import { AppState } from "react-native";
import { useAuth } from "@/features/auth/AuthProvider";
import { checkApiHealth } from "@/services/health";
import { connectivity } from "@/offline/connectivity";
import { createOutboxHandler } from "@/offline/handlers";
import { outbox } from "@/offline/outbox";

/** While offline, how often to check whether AKA LOZI is reachable again. */
const PROBE_INTERVAL_MS = 15_000;
/** Minimum wait before automatically re-sending an action that just failed. */
const RETRY_DELAY_MS = 15_000;

let syncNowImpl: (() => Promise<void>) | null = null;

/** Manual "Sync now" (Sync screen, status bar). */
export function syncNow(): Promise<void> {
  return syncNowImpl ? syncNowImpl() : Promise.resolve();
}

/**
 * Invisible component that keeps the phone and AKA LOZI in step:
 * - sends the outbox when the connection returns, when the app comes back to
 *   the foreground, and right after something is queued while online;
 * - while offline, quietly checks every 15 s whether AKA LOZI is reachable
 *   again (a phone can stay on Wi-Fi while the business server is unreachable).
 */
export function SyncEngine() {
  const { state, authorizedRequest } = useAuth();
  const userId = state.status === "signedIn" ? state.account.user.id : null;
  const handler = useMemo(
    () => (userId ? createOutboxHandler(authorizedRequest, userId) : null),
    [authorizedRequest, userId],
  );

  useEffect(() => {
    if (!handler || !userId) {
      syncNowImpl = null;
      return undefined;
    }

    /**
     * `force` (manual sync / reconnect) sends everything pending; otherwise an
     * entry that was just tried is left alone for RETRY_DELAY_MS, so a busy
     * server is not hammered.
     */
    const flush = async (force: boolean) => {
      const snap = outbox.get();
      if (snap.userId !== userId || snap.syncing) return;
      const now = Date.now();
      const due = snap.entries.some(
        (e) =>
          e.status === "pending" &&
          (force || e.lastAttemptAt === null || now - e.lastAttemptAt >= RETRY_DELAY_MS),
      );
      if (due) await outbox.run(handler);
    };

    syncNowImpl = async () => {
      if (!connectivity.get().online) {
        await checkApiHealth().catch(() => undefined);
      }
      if (connectivity.get().online) await flush(true);
    };

    const unsubscribeConnectivity = connectivity.subscribe(() => {
      if (connectivity.get().online) void flush(true);
    });
    // Something new was queued while online: send it right away.
    const unsubscribeOutbox = outbox.subscribe(() => {
      if (connectivity.get().online) void flush(false);
    });
    const appState = AppState.addEventListener("change", (next) => {
      if (next === "active") void syncNowImpl?.();
    });
    const timer = setInterval(() => {
      if (!connectivity.get().online) {
        void checkApiHealth().catch(() => undefined);
      } else {
        void flush(false);
      }
    }, PROBE_INTERVAL_MS);

    void flush(true);

    return () => {
      unsubscribeConnectivity();
      unsubscribeOutbox();
      appState.remove();
      clearInterval(timer);
      syncNowImpl = null;
    };
  }, [handler, userId]);

  return null;
}
