import { readJson, removeKey, removeKeysWithPrefix, writeJson } from "@/offline/kv";

/**
 * Saved copies of GET responses, so screens open instantly and keep working
 * without a connection. Entries are scoped per signed-in user (several founders
 * may share one phone) and wiped when that user signs out.
 *
 * A small in-memory mirror lets screens render saved data synchronously on the
 * first frame instead of flashing a spinner.
 */

export interface CachedResponse {
  payload: unknown;
  /** Epoch ms when the server returned this payload. */
  fetchedAt: number;
}

const PREFIX = "cache:";
const memory = new Map<string, CachedResponse>();

function cacheKey(userId: string, path: string): string {
  return `${PREFIX}${userId}:${path}`;
}

/** Synchronous read from the in-memory mirror only. */
export function peekCachedResponse(userId: string, path: string): CachedResponse | null {
  return memory.get(cacheKey(userId, path)) ?? null;
}

export async function readCachedResponse(
  userId: string,
  path: string,
): Promise<CachedResponse | null> {
  const key = cacheKey(userId, path);
  const hit = memory.get(key);
  if (hit) return hit;
  const stored = await readJson<CachedResponse>(key);
  if (stored && typeof stored.fetchedAt === "number") {
    memory.set(key, stored);
    return stored;
  }
  return null;
}

export async function writeCachedResponse(
  userId: string,
  path: string,
  payload: unknown,
  fetchedAt: number = Date.now(),
): Promise<void> {
  const key = cacheKey(userId, path);
  const entry: CachedResponse = { payload, fetchedAt };
  memory.set(key, entry);
  await writeJson(key, entry);
}

export async function forgetCachedResponse(userId: string, path: string): Promise<void> {
  const key = cacheKey(userId, path);
  memory.delete(key);
  await removeKey(key);
}

/** Removes every saved response for this user (on sign-out). */
export async function clearUserCache(userId: string): Promise<void> {
  const prefix = `${PREFIX}${userId}:`;
  for (const key of [...memory.keys()]) {
    if (key.startsWith(prefix)) memory.delete(key);
  }
  await removeKeysWithPrefix(prefix);
}

/** Test hook. */
export function resetCacheMemoryForTests(): void {
  memory.clear();
}
