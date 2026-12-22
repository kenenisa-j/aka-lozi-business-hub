import { createSecureTokenStorage } from "@/features/auth/token-storage";

/** Secure token persistence, using an in-memory stand-in for expo-secure-store. */

function fakeSecureStore() {
  const items = new Map<string, string>();
  return {
    items,
    getItemAsync: jest.fn(async (key: string) => items.get(key) ?? null),
    setItemAsync: jest.fn(async (key: string, value: string) => {
      items.set(key, value);
    }),
    deleteItemAsync: jest.fn(async (key: string) => {
      items.delete(key);
    }),
  };
}

const session = {
  accessToken: "access-1",
  refreshToken: "refresh-1",
  expiresAt: 1_800_000_000_000,
  tokenType: "bearer",
};

describe("secure token storage", () => {
  it("round-trips a session across separate keys", async () => {
    const store = fakeSecureStore();
    const storage = createSecureTokenStorage(store as never);

    await storage.save(session);
    expect(store.items.size).toBe(3);
    await expect(storage.load()).resolves.toEqual(session);
  });

  it("stores only tokens and expiry metadata (no passwords or profile data)", async () => {
    const store = fakeSecureStore();
    await createSecureTokenStorage(store as never).save(session);
    const meta = JSON.parse(
      [...store.items.entries()].find(([k]) => k.endsWith("meta"))?.[1] ?? "{}",
    ) as Record<string, unknown>;
    expect(Object.keys(meta).sort()).toEqual(["expiresAt", "tokenType"]);
  });

  it("returns null when nothing is stored", async () => {
    await expect(createSecureTokenStorage(fakeSecureStore() as never).load()).resolves.toBeNull();
  });

  it("discards partial or corrupt state", async () => {
    const store = fakeSecureStore();
    const storage = createSecureTokenStorage(store as never);
    await storage.save(session);
    store.items.set("akalozi.session.meta", "{not json");

    await expect(storage.load()).resolves.toBeNull();
    expect(store.items.size).toBe(0);
  });

  it("clear removes every key", async () => {
    const store = fakeSecureStore();
    const storage = createSecureTokenStorage(store as never);
    await storage.save(session);
    await storage.clear();
    expect(store.items.size).toBe(0);
  });

  it("does not leave a half-written session if a write fails", async () => {
    const store = fakeSecureStore();
    store.setItemAsync
      .mockImplementationOnce(async (key: string, value: string) => {
        store.items.set(key, value);
      })
      .mockRejectedValueOnce(new Error("keystore error"));
    const storage = createSecureTokenStorage(store as never);

    await expect(storage.save(session)).rejects.toThrow("keystore error");
    expect(store.items.size).toBe(0);
  });
});
