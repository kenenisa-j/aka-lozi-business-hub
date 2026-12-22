import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { ApiClientError, type RequestOptions } from "@/services/api-client";
import type { AccountSnapshot, BusinessMembershipSummary } from "@/types/api";
import { authApi, type RegisterInput } from "@/features/auth/auth-api";
import { SessionManager, type SessionEndReason } from "@/features/auth/session-manager";
import { requiresBusinessSelection } from "@/features/auth/business-selection";
import { loadAccount, restoreSession, type RestoreOutcome } from "@/features/auth/session-restore";
import { createSecureTokenStorage } from "@/features/auth/token-storage";
import { expenseDraftStore } from "@/features/expenses/draft-store";
import {
  clearVerifiedAccount,
  loadVerifiedAccount,
  saveVerifiedAccount,
} from "@/offline/account-snapshot";
import { clearUserCache, readCachedResponse, writeCachedResponse } from "@/offline/cache";
import { connectivity } from "@/offline/connectivity";
import {
  clearExpenseDraft,
  persistExpenseDraft,
  restoreExpenseDraft,
} from "@/offline/draft-persistence";
import { outbox } from "@/offline/outbox";

export type AuthState =
  /** Reading the stored session; no protected screen may render. */
  | { status: "restoring" }
  | { status: "signedOut"; notice: string | null }
  /**
   * A stored session exists but could not be verified and there is no saved
   * account to fall back on (first launch offline).
   */
  | { status: "unavailable"; message: string }
  /**
   * `offline`: the account is the last one the server confirmed for this
   * session; it is re-checked automatically when AKA LOZI can be reached.
   */
  | { status: "signedIn"; account: AccountSnapshot; offline?: boolean };

/**
 * - none:     signed in, but no active business membership.
 * - archived: the only membership(s) belong to archived businesses.
 * - ready:    an active business context is available.
 */
export type BusinessAccess = "none" | "archived" | "ready";

/** A GET result plus when it was fetched, if it came from the phone's saved copy. */
export interface CachedResult<T> {
  payload: T;
  /** null = fresh from the server; otherwise epoch ms of the saved copy. */
  savedAt: number | null;
}

interface AuthContextValue {
  state: AuthState;
  activeMembership: BusinessMembershipSummary | null;
  businessAccess: BusinessAccess;
  /**
   * True while the user can open several workspaces and has not picked one in
   * this session (Section 1, Page 6 — workspace selection).
   */
  businessSelectionRequired: boolean;
  signIn(email: string, password: string): Promise<void>;
  register(input: RegisterInput): Promise<{ requiresEmailConfirmation: boolean }>;
  signOut(): Promise<void>;
  retryRestore(): Promise<void>;
  /** Re-fetches /api/auth/me. Resolves to an error message, or null on success. */
  reloadAccount(): Promise<string | null>;
  selectBusiness(businessId: string): void;
  /**
   * Authenticated request. GET responses are saved on the phone; when AKA LOZI
   * cannot be reached, a GET resolves with the saved copy if there is one.
   */
  authorizedRequest<T = unknown>(
    path: string,
    options?: Omit<RequestOptions, "accessToken">,
  ): Promise<T>;
  /** GET that also reports whether the result is a saved (offline) copy. */
  cachedRequest<T = unknown>(path: string): Promise<CachedResult<T>>;
}

const AuthContext = createContext<AuthContextValue | null>(null);

const SESSION_END_NOTICE: Record<SessionEndReason, string> = {
  expired: "Your session has expired. Please sign in again.",
  revoked: "Your session is no longer valid. Please sign in again.",
};

function pickActiveMembership(
  memberships: readonly BusinessMembershipSummary[],
  selectedId: string | null,
): BusinessMembershipSummary | null {
  const selected = selectedId
    ? memberships.find((m) => m.businessId === selectedId)
    : undefined;
  if (selected) return selected;
  return (
    memberships.find((m) => m.businessStatus !== "archived") ??
    memberships[0] ??
    null
  );
}

export function AuthProvider({ children }: { children: ReactNode }) {
  const [manager] = useState(
    () => new SessionManager({ storage: createSecureTokenStorage(), api: authApi }),
  );
  const [state, setState] = useState<AuthState>({ status: "restoring" });
  const [selectedBusinessId, setSelectedBusinessId] = useState<string | null>(null);
  // Prevents duplicate concurrent login/registration submissions.
  const submittingRef = useRef(false);
  const userId = state.status === "signedIn" ? state.account.user.id : null;
  const userIdRef = useRef<string | null>(null);
  useEffect(() => {
    userIdRef.current = userId;
  }, [userId]);

  useEffect(() => {
    connectivity.start();
  }, []);

  /** Wipes everything this phone keeps for the user (sign-out / session end). */
  const forgetLocalData = useCallback(async (forUserId: string | null) => {
    outbox.unload();
    expenseDraftStore.clear();
    // At app start no account is loaded yet: fall back to the saved one's id.
    const id = forUserId ?? (await loadVerifiedAccount())?.account.user.id ?? null;
    await clearVerifiedAccount();
    if (id) {
      await Promise.all([clearUserCache(id), clearExpenseDraft(id)]);
    }
  }, []);

  useEffect(() => {
    return manager.onSessionEnded((reason) => {
      setSelectedBusinessId(null);
      void forgetLocalData(userIdRef.current);
      setState({ status: "signedOut", notice: SESSION_END_NOTICE[reason] });
    });
  }, [manager, forgetLocalData]);

  /** Turns a restore/load outcome into app state, using the saved account offline. */
  const applyOutcome = useCallback(async (outcome: RestoreOutcome) => {
    switch (outcome.kind) {
      case "signedIn":
        void saveVerifiedAccount(outcome.account);
        setState({ status: "signedIn", account: outcome.account });
        return;
      case "expired":
        void forgetLocalData(userIdRef.current);
        setState({ status: "signedOut", notice: outcome.message });
        return;
      case "unavailable": {
        const saved = await loadVerifiedAccount();
        if (saved) {
          setState({ status: "signedIn", account: saved.account, offline: true });
        } else {
          setState({ status: "unavailable", message: outcome.message });
        }
        return;
      }
      case "signedOut":
        setState({ status: "signedOut", notice: null });
        return;
    }
  }, [forgetLocalData]);

  // Initial session restoration (runs once).
  useEffect(() => {
    let active = true;
    void restoreSession(manager, authApi).then((outcome) => {
      if (active) void applyOutcome(outcome);
    });
    return () => {
      active = false;
    };
  }, [manager, applyOutcome]);

  // Per-user offline data: the outbox queue and the in-progress expense draft.
  useEffect(() => {
    if (!userId) return undefined;
    let stopDraft: (() => void) | null = null;
    let active = true;
    void (async () => {
      await outbox.load(userId);
      await restoreExpenseDraft(expenseDraftStore, userId);
      if (active) stopDraft = persistExpenseDraft(expenseDraftStore, userId);
    })();
    return () => {
      active = false;
      stopDraft?.();
    };
  }, [userId]);

  const applyAccountOutcome = useCallback(async () => {
    await applyOutcome(await loadAccount(manager, authApi));
  }, [manager, applyOutcome]);

  // Opened offline with the saved account: confirm it with the server as soon
  // as AKA LOZI is reachable again (this also catches revoked sessions).
  const offline = state.status === "signedIn" && state.offline === true;
  useEffect(() => {
    if (!offline) return undefined;
    let checking = false;
    const check = () => {
      if (checking || !connectivity.get().online) return;
      checking = true;
      void loadAccount(manager, authApi)
        .then((outcome) => {
          if (outcome.kind !== "unavailable") void applyOutcome(outcome);
        })
        .finally(() => {
          checking = false;
        });
    };
    check();
    return connectivity.subscribe(check);
  }, [offline, manager, applyOutcome]);

  const signIn = useCallback(
    async (email: string, password: string) => {
      if (submittingRef.current) return;
      submittingRef.current = true;
      try {
        const tokens = await authApi.login(email.trim(), password);
        await manager.establish(tokens);
        setSelectedBusinessId(null);
        // Load the authoritative account (incl. business status) from /me.
        await applyAccountOutcome();
      } finally {
        submittingRef.current = false;
      }
    },
    [manager, applyAccountOutcome],
  );

  const register = useCallback(
    async (input: RegisterInput) => {
      if (submittingRef.current) {
        return { requiresEmailConfirmation: false };
      }
      submittingRef.current = true;
      try {
        const result = await authApi.register({
          ...input,
          email: input.email.trim(),
          fullName: input.fullName.trim(),
          phone: input.phone?.trim() || undefined,
        });
        if (!result.session) {
          return { requiresEmailConfirmation: true };
        }
        await manager.establish(result.session);
        setSelectedBusinessId(null);
        await applyAccountOutcome();
        return { requiresEmailConfirmation: false };
      } finally {
        submittingRef.current = false;
      }
    },
    [manager, applyAccountOutcome],
  );

  const signOut = useCallback(async () => {
    const leavingUserId = userIdRef.current;
    const { localCleared, serverRevoked } = manager.signOut();
    try {
      await localCleared;
      // Saved screens and drafts are removed. Unsent outbox actions stay on the
      // phone for this founder and are sent at their next sign-in.
      await forgetLocalData(leavingUserId);
    } finally {
      setSelectedBusinessId(null);
      setState({ status: "signedOut", notice: null });
    }
    // Server-side revocation is best-effort and must not block the UI.
    void serverRevoked;
  }, [manager, forgetLocalData]);

  const retryRestore = useCallback(async () => {
    if (!manager.hasSession()) {
      setState({ status: "signedOut", notice: null });
      return;
    }
    await applyAccountOutcome();
  }, [manager, applyAccountOutcome]);

  const reloadAccount = useCallback(async () => {
    const outcome = await loadAccount(manager, authApi);
    if (outcome.kind === "signedIn" || outcome.kind === "expired") {
      await applyOutcome(outcome);
      return outcome.kind === "expired" ? outcome.message : null;
    }
    // Keep showing the last verified account; report the problem to the caller.
    return outcome.kind === "unavailable" ? outcome.message : null;
  }, [manager, applyOutcome]);

  const cachedRequest = useCallback(
    async <T,>(path: string): Promise<CachedResult<T>> => {
      const uid = userIdRef.current;
      // Known offline: answer from the saved copy right away instead of waiting
      // for a network timeout. The sync engine keeps probing in the background.
      if (uid && !connectivity.get().online) {
        const saved = await readCachedResponse(uid, path);
        if (saved) return { payload: saved.payload as T, savedAt: saved.fetchedAt };
      }
      try {
        const payload = await manager.authorizedRequest<T>(path);
        if (uid) void writeCachedResponse(uid, path, payload);
        return { payload, savedAt: null };
      } catch (error) {
        if (uid && error instanceof ApiClientError && error.isConnectivityError) {
          const saved = await readCachedResponse(uid, path);
          if (saved) return { payload: saved.payload as T, savedAt: saved.fetchedAt };
        }
        throw error;
      }
    },
    [manager],
  );

  const authorizedRequest = useCallback(
    async <T,>(path: string, options?: Omit<RequestOptions, "accessToken">) => {
      if ((options?.method ?? "GET") === "GET" && options?.body === undefined) {
        return (await cachedRequest<T>(path)).payload;
      }
      return manager.authorizedRequest<T>(path, options);
    },
    [manager, cachedRequest],
  );

  const memberships = state.status === "signedIn" ? state.account.memberships : null;
  const activeMembership = useMemo(
    () => (memberships ? pickActiveMembership(memberships, selectedBusinessId) : null),
    [memberships, selectedBusinessId],
  );

  const businessAccess: BusinessAccess =
    !memberships || memberships.length === 0
      ? "none"
      : activeMembership?.businessStatus === "archived"
        ? "archived"
        : "ready";

  const businessSelectionRequired = memberships
    ? requiresBusinessSelection(memberships, selectedBusinessId)
    : false;

  const value = useMemo<AuthContextValue>(
    () => ({
      state,
      activeMembership,
      businessAccess,
      businessSelectionRequired,
      signIn,
      register,
      signOut,
      retryRestore,
      reloadAccount,
      selectBusiness: setSelectedBusinessId,
      authorizedRequest,
      cachedRequest,
    }),
    [
      state,
      activeMembership,
      businessAccess,
      businessSelectionRequired,
      signIn,
      register,
      signOut,
      retryRestore,
      reloadAccount,
      authorizedRequest,
      cachedRequest,
    ],
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth(): AuthContextValue {
  const value = useContext(AuthContext);
  if (!value) {
    throw new Error("useAuth must be used within <AuthProvider>.");
  }
  return value;
}

/** For screens that only render while signed in (guarded by Stack.Protected). */
export function useSignedInAccount(): AccountSnapshot | null {
  const { state } = useAuth();
  return state.status === "signedIn" ? state.account : null;
}
