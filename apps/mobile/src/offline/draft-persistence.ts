import type { ExpenseDraft, ExpenseDraftStore } from "@/features/expenses/draft-store";
import { readJson, removeKey, writeJson } from "@/offline/kv";

/**
 * Keeps the in-progress expense (typed values, category, funding choice) on
 * the phone, so closing the app or losing the connection never loses it.
 * Scoped per user; removed on sign-out.
 */
const keyFor = (userId: string) => `draft:expense:${userId}`;

export async function restoreExpenseDraft(
  store: ExpenseDraftStore,
  userId: string,
): Promise<void> {
  const saved = await readJson<ExpenseDraft>(keyFor(userId));
  if (saved && typeof saved.businessId === "string" && saved.values && !store.get()) {
    store.replace(saved);
  }
}

/** Starts saving every change of the draft. Returns a stop function. */
export function persistExpenseDraft(store: ExpenseDraftStore, userId: string): () => void {
  let timer: ReturnType<typeof setTimeout> | null = null;
  const unsubscribe = store.subscribe(() => {
    if (timer) clearTimeout(timer);
    // Debounced: typing produces many updates.
    timer = setTimeout(() => {
      const draft = store.get();
      if (draft) void writeJson(keyFor(userId), draft);
      else void removeKey(keyFor(userId));
    }, 300);
  });
  return () => {
    if (timer) clearTimeout(timer);
    unsubscribe();
  };
}

export async function clearExpenseDraft(userId: string): Promise<void> {
  await removeKey(keyFor(userId));
}
