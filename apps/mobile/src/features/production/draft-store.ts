import { useSyncExternalStore } from "react";
import { readJson, removeKey, writeJson } from "@/offline/kv";
import type { BatchDraft } from "@/features/production/model";

/**
 * The production batch being prepared. It is saved on the phone after every
 * change, so closing the app or losing signal never loses it. A draft here is
 * NOT a batch on AKA LOZI: nothing is sent until the user completes it (or saves
 * it as a draft on AKA LOZI), and stock never changes from a draft.
 */
interface State {
  userId: string | null;
  draft: BatchDraft | null;
  loaded: boolean;
}

let state: State = { userId: null, draft: null, loaded: false };
const listeners = new Set<() => void>();
const keyOf = (userId: string) => `production:draft:${userId}`;

function emit(next: State) {
  state = next;
  listeners.forEach((l) => l());
}

function save() {
  if (!state.userId) return;
  if (state.draft) void writeJson(keyOf(state.userId), state.draft);
  else void removeKey(keyOf(state.userId));
}

export const draftStore = {
  get: (): State => state,
  subscribe(listener: () => void) {
    listeners.add(listener);
    return () => {
      listeners.delete(listener);
    };
  },
  /** Reads the saved draft for this user (once per sign-in). */
  async load(userId: string): Promise<void> {
    if (state.userId === userId && state.loaded) return;
    emit({ userId, draft: null, loaded: false });
    const saved = await readJson<BatchDraft>(keyOf(userId));
    const valid =
      saved && typeof saved.clientBatchId === "string" && typeof saved.materials === "object" && Array.isArray(saved.losses);
    emit({ userId, draft: valid ? saved : null, loaded: true });
  },
  start(draft: BatchDraft) {
    emit({ ...state, draft });
    save();
  },
  update(change: (draft: BatchDraft) => BatchDraft) {
    if (!state.draft) return;
    emit({ ...state, draft: change(state.draft) });
    save();
  },
  clear() {
    emit({ ...state, draft: null });
    save();
  },
  /** Test hook. */
  resetForTests() {
    state = { userId: null, draft: null, loaded: false };
    listeners.clear();
  },
};

export function useDraftState(): State {
  return useSyncExternalStore(draftStore.subscribe, draftStore.get);
}
