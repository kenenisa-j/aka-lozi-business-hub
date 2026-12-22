import { useSyncExternalStore } from "react";
import { readJson, removeKey, writeJson } from "@/offline/kv";
import type { RequestDraft } from "@/features/stock-requests/model";

/**
 * The stock request being prepared. It is saved on the phone after every change, so closing the
 * app or losing signal never loses it. A draft here is NOT a request on AKA LOZI: the founders
 * cannot see it until it is sent.
 */
interface State {
  userId: string | null;
  draft: RequestDraft | null;
  loaded: boolean;
}

let state: State = { userId: null, draft: null, loaded: false };
const listeners = new Set<() => void>();
const keyOf = (userId: string) => `stock-request:draft:${userId}`;

function emit(next: State) {
  state = next;
  listeners.forEach((l) => l());
}

function save() {
  if (!state.userId) return;
  if (state.draft) void writeJson(keyOf(state.userId), state.draft);
  else void removeKey(keyOf(state.userId));
}

export const requestDraftStore = {
  get: (): State => state,
  subscribe(listener: () => void) {
    listeners.add(listener);
    return () => {
      listeners.delete(listener);
    };
  },
  async load(userId: string): Promise<void> {
    if (state.userId === userId && state.loaded) return;
    emit({ userId, draft: null, loaded: false });
    const saved = await readJson<RequestDraft>(keyOf(userId));
    const valid = saved && typeof saved.clientRequestId === "string" && Array.isArray(saved.items);
    emit({ userId, draft: valid ? saved : null, loaded: true });
  },
  start(draft: RequestDraft) {
    emit({ ...state, draft });
    save();
  },
  update(change: (draft: RequestDraft) => RequestDraft) {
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

export function useRequestDraft(): State {
  return useSyncExternalStore(requestDraftStore.subscribe, requestDraftStore.get);
}
