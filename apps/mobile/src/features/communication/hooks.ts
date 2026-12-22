import { useCallback, useEffect, useMemo, useState } from "react";
import { useFocusEffect } from "expo-router";
import { useAuth } from "@/features/auth/AuthProvider";
import { parseBusinessMembersEnvelope } from "@/features/approvals/parsers";
import { useBusinessResource } from "@/features/dashboard/use-business-resource";
import { connectivity } from "@/offline/connectivity";
import { outbox, useOutbox, type OutboxEntry } from "@/offline/outbox";
import { ANNOUNCEMENT_TAG, MESSAGE_TAG } from "@/features/communication/api";

export function useCommunicationContext() {
  const { activeMembership, authorizedRequest, state } = useAuth();
  const role = activeMembership?.role ?? null;
  return {
    businessId: activeMembership?.businessId ?? null,
    userId: state.status === "signedIn" ? state.account.user.id : null,
    role,
    request: authorizedRequest,
    /** Partners and managers publish and edit announcements. */
    canPublish: role === "partner" || role === "manager",
  };
}

/** Everyone in the business (active members), with a name lookup. */
export function useMembers(businessId: string | null, reloadToken = 0) {
  const members = useBusinessResource(
    businessId ? `/api/businesses/${encodeURIComponent(businessId)}` : null,
    parseBusinessMembersEnvelope,
    reloadToken,
  );
  return useMemo(() => {
    const list = members.state.status === "ready" ? members.state.data : [];
    const names = new Map(list.map((m) => [m.userId, m.fullName]));
    return {
      status: members.state.status,
      members: list,
      nameOf: (userId: string) => names.get(userId) ?? "A team member",
    };
  }, [members.state]);
}

/** Reloads on a fixed interval while the screen is focused and the phone is online. */
export function useFocusedPolling(reload: () => void, everyMs: number) {
  useFocusEffect(
    useCallback(() => {
      const timer = setInterval(() => {
        if (connectivity.get().online) reload();
      }, everyMs);
      return () => clearInterval(timer);
    }, [reload, everyMs]),
  );
}

/** Reloads when the screen is shown (including coming back to it). */
export function useReloadOnFocus(): [number, () => void] {
  const [token, setToken] = useState(0);
  const reload = useCallback(() => setToken((n) => n + 1), []);
  useFocusEffect(
    useCallback(() => {
      setToken((n) => n + 1);
    }, []),
  );
  return [token, reload];
}

/** Messages typed on this phone that haven't reached the conversation yet. */
export function useWaitingMessages(businessId: string | null, conversationId: string | null) {
  const { entries } = useOutbox();
  return useMemo(
    () =>
      entries.filter(
        (e): e is OutboxEntry =>
          e.operation.kind === "api.call" &&
          e.operation.businessId === businessId &&
          e.operation.tag === MESSAGE_TAG &&
          (conversationId === null || e.operation.refId === conversationId),
      ),
    [entries, businessId, conversationId],
  );
}

/** Announcement changes saved on this phone and waiting to go out. */
export function useWaitingAnnouncements(businessId: string | null) {
  const { entries } = useOutbox();
  return useMemo(
    () =>
      entries.filter(
        (e) =>
          e.operation.kind === "api.call" &&
          e.operation.businessId === businessId &&
          e.operation.tag === ANNOUNCEMENT_TAG,
      ),
    [entries, businessId],
  );
}

/**
 * Calls `onSettled` whenever something leaves the outbox (it was sent), so a
 * screen can refetch and show the now-saved record.
 */
export function useOnOutboxSettled(onSettled: () => void) {
  useEffect(() => {
    let count = outbox.get().entries.length;
    return outbox.subscribe(() => {
      const next = outbox.get().entries.length;
      if (next < count) onSettled();
      count = next;
    });
  }, [onSettled]);
}
