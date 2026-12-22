import { useSyncExternalStore } from "react";
import { ApiClientError } from "@/services/api-client";
import { SessionExpiredError } from "@/features/auth/session-manager";
import type { ExpenseDraft } from "@/features/expenses/draft-store";
import type { LocalReceipt } from "@/features/expenses/receipts";
import { readJson, writeJson } from "@/offline/kv";

/**
 * The outbox: actions a founder took while offline (or while AKA LOZI could not
 * be reached), saved on the phone and sent in order once the connection is
 * back.
 *
 * Integrity rules:
 * - Nothing in the outbox counts as done. A queued approval is NOT an approval;
 *   the backend still checks permissions, revisions and the three-founder rule
 *   when the action is finally sent.
 * - Every action is safe to send more than once: expense submission uses an
 *   Idempotency-Key, approve/reject are idempotent on the backend for an
 *   identical decision, and a repeated expense create is detected through the
 *   unique reference number (see handlers.ts).
 * - Conflicts (the expense changed on the server meanwhile) are never resolved
 *   silently; the entry is kept and shown to the user.
 */

export type ExpenseDecision = "approve" | "reject";

export type OutboxOperation =
  | {
      kind: "expense.save";
      businessId: string;
      /** true: save and send for approval; false: save as draft only. */
      submit: boolean;
      draft: ExpenseDraft;
    }
  | {
      kind: "expense.decision";
      businessId: string;
      expenseId: string;
      approvalRoundId: string;
      expenseRevisionNumber: number;
      decision: ExpenseDecision;
      comment: string | null;
    }
  | {
      /** A receipt photo added to an expense that already exists on the server. */
      kind: "receipt.upload";
      businessId: string;
      expenseId: string;
      referenceNumber: string;
      receipt: LocalReceipt;
    }
  | {
      /**
       * A single backend call that is safe to repeat: either it carries an
       * Idempotency-Key, or the backend treats a repeat as a no-op (for
       * example an identical approval decision).
       */
      kind: "api.call";
      businessId: string;
      method: "POST" | "PATCH";
      path: string;
      body: Record<string, unknown>;
      idempotencyKey: string | null;
      /** What this is, for screens that show waiting work (e.g. "procurement.order"). */
      tag: string;
      /** The record it belongs to, when there is one (e.g. a purchase order id). */
      refId: string | null;
    };

export type OutboxStatus = "pending" | "syncing" | "failed" | "conflict";

export interface OutboxEntry {
  id: string;
  createdAt: number;
  status: OutboxStatus;
  attempts: number;
  lastAttemptAt: number | null;
  /** Plain-language explanation for failed/conflict entries. */
  message: string | null;
  /** Shown in lists, e.g. "Expense: Fuel for delivery". */
  title: string;
  subtitle: string;
  operation: OutboxOperation;
}

export interface OutboxSnapshot {
  userId: string | null;
  entries: readonly OutboxEntry[];
  /** Epoch ms of the last time every pending action was sent successfully. */
  lastSyncedAt: number | null;
  syncing: boolean;
}

/** Runs one operation against the backend. Resolves on confirmed success. */
export type OperationHandler = (
  entry: OutboxEntry,
  progress: (operation: OutboxOperation) => void,
) => Promise<void>;

type Listener = () => void;

const EMPTY: OutboxSnapshot = { userId: null, entries: [], lastSyncedAt: null, syncing: false };

let snapshot: OutboxSnapshot = EMPTY;
const listeners = new Set<Listener>();
let running: Promise<SyncRunResult> | null = null;

function emit(next: OutboxSnapshot) {
  snapshot = next;
  listeners.forEach((listener) => listener());
}

const entriesKey = (userId: string) => `outbox:${userId}:entries`;
const syncedKey = (userId: string) => `outbox:${userId}:lastSyncedAt`;

function persist() {
  const { userId, entries, lastSyncedAt } = snapshot;
  if (!userId) return;
  // Never persist the transient "syncing" state: after a crash those entries
  // must be retried.
  void writeJson(
    entriesKey(userId),
    entries.map((e) => (e.status === "syncing" ? { ...e, status: "pending" } : e)),
  );
  void writeJson(syncedKey(userId), lastSyncedAt);
}

function setEntries(entries: OutboxEntry[], extra: Partial<OutboxSnapshot> = {}) {
  emit({ ...snapshot, ...extra, entries });
  persist();
}

function newId(): string {
  return `ob_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 10)}`;
}

export interface SyncRunResult {
  sent: number;
  /** Stopped early because the connection dropped. */
  interrupted: boolean;
}

export const outbox = {
  get: (): OutboxSnapshot => snapshot,
  subscribe(listener: Listener): () => void {
    listeners.add(listener);
    return () => {
      listeners.delete(listener);
    };
  },

  /** Loads the saved queue for the signed-in user (call on sign-in/restore). */
  async load(userId: string): Promise<void> {
    if (snapshot.userId === userId) return;
    const [entries, lastSyncedAt] = await Promise.all([
      readJson<OutboxEntry[]>(entriesKey(userId)),
      readJson<number>(syncedKey(userId)),
    ]);
    emit({
      userId,
      entries: (Array.isArray(entries) ? entries : []).map((e) =>
        e.status === "syncing" ? { ...e, status: "pending" as const } : e,
      ),
      lastSyncedAt: typeof lastSyncedAt === "number" ? lastSyncedAt : null,
      syncing: false,
    });
  },

  /**
   * Detaches from the current user (sign-out). The queue stays saved on the
   * phone and is sent the next time the same founder signs in.
   */
  unload(): void {
    emit(EMPTY);
  },

  enqueue(
    input: Pick<OutboxEntry, "title" | "subtitle" | "operation">,
    now: number = Date.now(),
  ): OutboxEntry {
    if (!snapshot.userId) {
      throw new Error("Sign in before saving changes on this phone.");
    }
    const entry: OutboxEntry = {
      id: newId(),
      createdAt: now,
      status: "pending",
      attempts: 0,
      lastAttemptAt: null,
      message: null,
      ...input,
    };
    setEntries([...snapshot.entries, entry]);
    return entry;
  },

  /** Puts a failed/conflict entry back in line. */
  retry(id: string): void {
    setEntries(
      snapshot.entries.map((e) =>
        e.id === id && e.status !== "syncing" ? { ...e, status: "pending", message: null } : e,
      ),
    );
  },

  /** Removes an entry the user no longer wants to send. */
  discard(id: string): void {
    setEntries(snapshot.entries.filter((e) => e.id !== id || e.status === "syncing"));
  },

  pendingCount(): number {
    return snapshot.entries.filter((e) => e.status === "pending" || e.status === "syncing").length;
  },

  /**
   * Sends pending entries oldest-first. Stops at the first connectivity
   * failure (keeping order); a rejected entry is marked and the next one runs.
   * Only one run happens at a time.
   */
  run(handler: OperationHandler, now: () => number = Date.now): Promise<SyncRunResult> {
    if (running) return running;
    const userId = snapshot.userId;
    if (!userId) return Promise.resolve({ sent: 0, interrupted: false });

    const task = (async (): Promise<SyncRunResult> => {
      let sent = 0;
      emit({ ...snapshot, syncing: true });
      try {
        for (;;) {
          if (snapshot.userId !== userId) return { sent, interrupted: true };
          const next = snapshot.entries.find((e) => e.status === "pending");
          if (!next) break;

          const update = (patch: Partial<OutboxEntry>) =>
            setEntries(snapshot.entries.map((e) => (e.id === next.id ? { ...e, ...patch } : e)));

          update({ status: "syncing", attempts: next.attempts + 1, lastAttemptAt: now() });
          try {
            await handler(next, (operation) => update({ operation }));
            setEntries(snapshot.entries.filter((e) => e.id !== next.id));
            sent += 1;
          } catch (error) {
            const outcome = classifySyncError(error);
            update({ status: outcome.status, message: outcome.message });
            if (outcome.stop) return { sent, interrupted: true };
          }
        }
        if (!snapshot.entries.some((e) => e.status === "failed" || e.status === "conflict")) {
          emit({ ...snapshot, lastSyncedAt: now() });
          persist();
        }
        return { sent, interrupted: false };
      } finally {
        emit({ ...snapshot, syncing: false });
      }
    })();

    running = task;
    void task.finally(() => {
      if (running === task) running = null;
    });
    return task;
  },

  /** Test hook. */
  resetForTests(): void {
    running = null;
    listeners.clear();
    snapshot = EMPTY;
  },
};

/**
 * Maps a send failure to what happens to the entry:
 * - connection problems / server hiccups: stay pending, stop this run
 * - 409: conflict the user must look at
 * - other rejections: failed, with the server's reason in plain words
 */
export function classifySyncError(error: unknown): {
  status: OutboxStatus;
  message: string | null;
  stop: boolean;
} {
  if (error instanceof SessionExpiredError) {
    return { status: "pending", message: "Sign in again to send this.", stop: true };
  }
  if (error instanceof ApiClientError) {
    if (error.isConnectivityError) {
      return { status: "pending", message: null, stop: true };
    }
    if (error.status === 429 || (error.status !== null && error.status >= 500)) {
      return {
        status: "pending",
        message: "AKA LOZI was busy. It will try again shortly.",
        stop: true,
      };
    }
    if (error.status === 409) {
      return { status: "conflict", message: plainConflictMessage(error.message), stop: false };
    }
    if (error.status === 403) {
      return {
        status: "failed",
        message: "Your role doesn't allow this action, so it wasn't sent.",
        stop: false,
      };
    }
    if (error.status === 404) {
      return {
        status: "failed",
        message: "This record no longer exists, so the change wasn't sent.",
        stop: false,
      };
    }
    return { status: "failed", message: stripTechnicalPrefix(error.message), stop: false };
  }
  if (error instanceof Error && (error.name === "DraftError" || error.name === "ReceiptPhotoError")) {
    return { status: "failed", message: error.message, stop: false };
  }
  return { status: "failed", message: "Something went wrong sending this.", stop: false };
}

function stripTechnicalPrefix(message: string): string {
  return message.replace(/^(Conflict|Forbidden|Not found|Validation error):\s*/i, "");
}

function plainConflictMessage(message: string): string {
  const text = message.toLowerCase();
  if (text.includes("stale") || text.includes("does not match") || text.includes("revision")) {
    return "This expense changed after you acted on it. Open it, check the latest version and try again.";
  }
  if (text.includes("already complete")) {
    return "You had already recorded a different decision on this expense.";
  }
  if (text.includes("reference number already exists")) {
    return "Another expense already uses this reference number. Edit it and send again.";
  }
  return stripTechnicalPrefix(message);
}

export function useOutbox(): OutboxSnapshot {
  return useSyncExternalStore(outbox.subscribe, outbox.get);
}
