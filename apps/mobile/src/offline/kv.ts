/**
 * Durable key-value storage for offline data (cached screens, drafts, the
 * outbox). Backed by expo-sqlite's kv-store in the app's private sandbox, so it
 * survives app restarts.
 *
 * Never put credentials here: session tokens stay in expo-secure-store
 * (see features/auth/token-storage.ts).
 *
 * Tests (and any environment without the native module) fall back to an
 * in-memory store.
 */

export interface KeyValueStore {
  getItem(key: string): Promise<string | null>;
  setItem(key: string, value: string): Promise<void>;
  removeItem(key: string): Promise<void>;
  getAllKeys(): Promise<string[]>;
}

const DATABASE_NAME = "akalozi-offline.db";

export function createMemoryStore(): KeyValueStore {
  const data = new Map<string, string>();
  return {
    getItem: async (key) => data.get(key) ?? null,
    setItem: async (key, value) => {
      data.set(key, value);
    },
    removeItem: async (key) => {
      data.delete(key);
    },
    getAllKeys: async () => [...data.keys()],
  };
}

function createSqliteStore(): KeyValueStore {
  // Required lazily so unit tests never load the native module.
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const { SQLiteStorage } = require("expo-sqlite/kv-store") as typeof import("expo-sqlite/kv-store");
  const storage = new SQLiteStorage(DATABASE_NAME);
  return {
    getItem: (key) => storage.getItemAsync(key),
    setItem: (key, value) => storage.setItemAsync(key, value),
    removeItem: async (key) => {
      await storage.removeItemAsync(key);
    },
    getAllKeys: () => storage.getAllKeysAsync(),
  };
}

let store: KeyValueStore | null = null;

export function getStore(): KeyValueStore {
  if (!store) {
    try {
      store = process.env.NODE_ENV === "test" ? createMemoryStore() : createSqliteStore();
    } catch {
      store = createMemoryStore();
    }
  }
  return store;
}

/** Test hook: replace the backing store. */
export function setStoreForTests(next: KeyValueStore | null): void {
  store = next;
}

export async function readJson<T>(key: string): Promise<T | null> {
  try {
    const raw = await getStore().getItem(key);
    return raw ? (JSON.parse(raw) as T) : null;
  } catch {
    return null;
  }
}

export async function writeJson(key: string, value: unknown): Promise<void> {
  try {
    await getStore().setItem(key, JSON.stringify(value));
  } catch {
    // Storage full or unavailable: offline data is best-effort, never fatal.
  }
}

export async function removeKey(key: string): Promise<void> {
  try {
    await getStore().removeItem(key);
  } catch {
    // ignore
  }
}

export async function removeKeysWithPrefix(prefix: string): Promise<void> {
  try {
    const keys = await getStore().getAllKeys();
    await Promise.all(keys.filter((k) => k.startsWith(prefix)).map((k) => removeKey(k)));
  } catch {
    // ignore
  }
}
