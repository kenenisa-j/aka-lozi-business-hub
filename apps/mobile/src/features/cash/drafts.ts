import { useSyncExternalStore } from "react";
import { readJson, removeKey, writeJson } from "@/offline/kv";
import type { ClosingDraft, HandoverDraft } from "@/features/cash/model";

/**
 * A draft kept on the phone and saved after every change, so closing the app or losing signal
 * never loses it. A draft is not a closing or a handover on AKA LOZI: nobody else can see it.
 */
interface State<T> {
  userId: string | null;
  draft: T | null;
  loaded: boolean;
}

export function createDraftStore<T>(prefix: string, isValid: (value: unknown) => boolean) {
  let state: State<T> = { userId: null, draft: null, loaded: false };
  const listeners = new Set<() => void>();
  const keyOf = (userId: string) => `${prefix}:${userId}`;
  const emit = (next: State<T>) => {
    state = next;
    listeners.forEach((l) => l());
  };
  const save = () => {
    if (!state.userId) return;
    if (state.draft) void writeJson(keyOf(state.userId), state.draft);
    else void removeKey(keyOf(state.userId));
  };
  const store = {
    get: (): State<T> => state,
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    async load(userId: string): Promise<void> {
      if (state.userId === userId && state.loaded) return;
      emit({ userId, draft: null, loaded: false });
      const saved = await readJson<T>(keyOf(userId));
      emit({ userId, draft: saved && isValid(saved) ? saved : null, loaded: true });
    },
    start(draft: T) {
      emit({ ...state, draft });
      save();
    },
    update(change: (draft: T) => T) {
      if (!state.draft) return;
      emit({ ...state, draft: change(state.draft) });
      save();
    },
    clear() {
      emit({ ...state, draft: null });
      save();
    },
    resetForTests() {
      state = { userId: null, draft: null, loaded: false };
      listeners.clear();
    },
  };
  const useDraft = () => useSyncExternalStore(store.subscribe, store.get);
  return { store, useDraft };
}

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null;

export const closingDrafts = createDraftStore<ClosingDraft>("closing:draft", (v) => isObj(v) && typeof v.clientClosingId === "string" && typeof v.businessDate === "string");
export const handoverDrafts = createDraftStore<HandoverDraft>("handover:draft", (v) => isObj(v) && typeof v.clientHandoverId === "string");
