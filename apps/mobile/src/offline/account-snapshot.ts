import type { AccountSnapshot } from "@/types/api";
import { readJson, removeKey, writeJson } from "@/offline/kv";

/**
 * The last account (profile + business memberships) the server confirmed for
 * the session stored on this phone. Used only to open the app offline; it is
 * replaced as soon as the server can be reached, and wiped on sign-out or when
 * the session ends. It contains no credentials.
 */
const KEY = "auth:lastVerifiedAccount";

interface SavedAccount {
  account: AccountSnapshot;
  verifiedAt: number;
}

export async function saveVerifiedAccount(
  account: AccountSnapshot,
  now: number = Date.now(),
): Promise<void> {
  await writeJson(KEY, { account, verifiedAt: now } satisfies SavedAccount);
}

export async function loadVerifiedAccount(): Promise<SavedAccount | null> {
  const saved = await readJson<SavedAccount>(KEY);
  if (!saved || typeof saved.verifiedAt !== "number" || !saved.account?.user?.id) {
    return null;
  }
  return saved;
}

export async function clearVerifiedAccount(): Promise<void> {
  await removeKey(KEY);
}
