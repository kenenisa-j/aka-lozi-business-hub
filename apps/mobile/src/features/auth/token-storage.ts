import * as SecureStore from "expo-secure-store";

/**
 * Persists session credentials in the platform keystore via expo-secure-store
 * (Android Keystore-backed encrypted storage). Only tokens and their expiry are
 * stored — never passwords or profile data.
 *
 * Tokens are stored under separate keys so each value stays well below
 * SecureStore's recommended 2 KB per-item size.
 */

export interface StoredSession {
  accessToken: string;
  refreshToken: string;
  /** Epoch milliseconds when the access token expires. */
  expiresAt: number;
  tokenType: string;
}

export interface TokenStorage {
  load(): Promise<StoredSession | null>;
  save(session: StoredSession): Promise<void>;
  clear(): Promise<void>;
}

const KEYS = {
  accessToken: "akalozi.session.accessToken",
  refreshToken: "akalozi.session.refreshToken",
  meta: "akalozi.session.meta",
} as const;

const STORE_OPTIONS: SecureStore.SecureStoreOptions = {
  // Not synced to other devices / backups; readable only while unlocked.
  keychainAccessible: SecureStore.WHEN_UNLOCKED_THIS_DEVICE_ONLY,
};

function parseMeta(raw: string): Pick<StoredSession, "expiresAt" | "tokenType"> | null {
  try {
    const value = JSON.parse(raw) as unknown;
    if (
      typeof value === "object" &&
      value !== null &&
      typeof (value as { expiresAt?: unknown }).expiresAt === "number" &&
      typeof (value as { tokenType?: unknown }).tokenType === "string"
    ) {
      const { expiresAt, tokenType } = value as {
        expiresAt: number;
        tokenType: string;
      };
      return Number.isFinite(expiresAt) ? { expiresAt, tokenType } : null;
    }
    return null;
  } catch {
    return null;
  }
}

export function createSecureTokenStorage(
  store: Pick<
    typeof SecureStore,
    "getItemAsync" | "setItemAsync" | "deleteItemAsync"
  > = SecureStore,
): TokenStorage {
  async function clear(): Promise<void> {
    // Attempt every key even if one deletion fails.
    await Promise.allSettled(
      Object.values(KEYS).map((key) => store.deleteItemAsync(key, STORE_OPTIONS)),
    );
  }

  return {
    async load() {
      const [accessToken, refreshToken, rawMeta] = await Promise.all([
        store.getItemAsync(KEYS.accessToken, STORE_OPTIONS),
        store.getItemAsync(KEYS.refreshToken, STORE_OPTIONS),
        store.getItemAsync(KEYS.meta, STORE_OPTIONS),
      ]);

      if (!accessToken && !refreshToken && !rawMeta) {
        return null;
      }

      const meta = rawMeta ? parseMeta(rawMeta) : null;
      if (!accessToken || !refreshToken || !meta) {
        // Partial or corrupt state (e.g. interrupted write): discard it.
        await clear();
        return null;
      }

      return { accessToken, refreshToken, ...meta };
    },

    async save(session) {
      try {
        await store.setItemAsync(KEYS.accessToken, session.accessToken, STORE_OPTIONS);
        await store.setItemAsync(KEYS.refreshToken, session.refreshToken, STORE_OPTIONS);
        await store.setItemAsync(
          KEYS.meta,
          JSON.stringify({ expiresAt: session.expiresAt, tokenType: session.tokenType }),
          STORE_OPTIONS,
        );
      } catch (error) {
        // Never leave a half-written session behind.
        await clear();
        throw error;
      }
    },

    clear,
  };
}
