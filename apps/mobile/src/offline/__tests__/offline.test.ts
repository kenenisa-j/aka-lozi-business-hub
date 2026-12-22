import { ApiClientError } from "@/services/api-client";
import { SessionExpiredError } from "@/features/auth/session-manager";
import { createMemoryStore, setStoreForTests } from "@/offline/kv";
import {
  classifySyncError,
  outbox,
  type OutboxEntry,
  type OutboxOperation,
} from "@/offline/outbox";
import {
  clearUserCache,
  peekCachedResponse,
  readCachedResponse,
  resetCacheMemoryForTests,
  writeCachedResponse,
} from "@/offline/cache";
import { connectivity } from "@/offline/connectivity";
import { createOutboxHandler } from "@/offline/handlers";

const decision = (expenseId: string): OutboxOperation => ({
  kind: "expense.decision",
  businessId: "biz-1",
  expenseId,
  approvalRoundId: "round-1",
  expenseRevisionNumber: 2,
  decision: "approve",
  comment: null,
});

const offlineError = () => new ApiClientError("offline", "NETWORK_ERROR", null);

beforeEach(() => {
  setStoreForTests(createMemoryStore());
  outbox.resetForTests();
  resetCacheMemoryForTests();
  connectivity.resetForTests();
});

describe("outbox", () => {
  it("refuses to queue without a signed-in user", () => {
    expect(() => outbox.enqueue({ title: "t", subtitle: "s", operation: decision("e1") })).toThrow();
  });

  it("sends entries oldest first and removes them on success", async () => {
    await outbox.load("user-1");
    outbox.enqueue({ title: "a", subtitle: "", operation: decision("e1") });
    outbox.enqueue({ title: "b", subtitle: "", operation: decision("e2") });
    const seen: string[] = [];
    const result = await outbox.run(async (entry) => {
      if (entry.operation.kind === "expense.decision") seen.push(entry.operation.expenseId);
    });
    expect(seen).toEqual(["e1", "e2"]);
    expect(result).toEqual({ sent: 2, interrupted: false });
    expect(outbox.get().entries).toHaveLength(0);
    expect(outbox.get().lastSyncedAt).not.toBeNull();
  });

  it("stops on a connection failure and keeps the entry pending, in order", async () => {
    await outbox.load("user-1");
    outbox.enqueue({ title: "a", subtitle: "", operation: decision("e1") });
    outbox.enqueue({ title: "b", subtitle: "", operation: decision("e2") });
    const handler = jest.fn(async () => {
      throw offlineError();
    });
    const result = await outbox.run(handler);
    expect(handler).toHaveBeenCalledTimes(1);
    expect(result.interrupted).toBe(true);
    const entries = outbox.get().entries;
    expect(entries.map((e) => e.status)).toEqual(["pending", "pending"]);
    expect(entries[0]!.attempts).toBe(1);
    expect(outbox.get().lastSyncedAt).toBeNull();
  });

  it("marks a conflict and continues with the next entry", async () => {
    await outbox.load("user-1");
    outbox.enqueue({ title: "a", subtitle: "", operation: decision("e1") });
    outbox.enqueue({ title: "b", subtitle: "", operation: decision("e2") });
    await outbox.run(async (entry) => {
      if (entry.operation.kind === "expense.decision" && entry.operation.expenseId === "e1") {
        throw new ApiClientError("Conflict: approval request is stale", "CONFLICT", 409);
      }
    });
    const entries = outbox.get().entries;
    expect(entries).toHaveLength(1);
    expect(entries[0]!.status).toBe("conflict");
    expect(entries[0]!.message).toMatch(/changed after you acted/);
    // Not everything was sent, so "last synced" is not moved forward.
    expect(outbox.get().lastSyncedAt).toBeNull();
  });

  it("retry puts a conflict back in line; discard removes it", async () => {
    await outbox.load("user-1");
    const entry = outbox.enqueue({ title: "a", subtitle: "", operation: decision("e1") });
    await outbox.run(async () => {
      throw new ApiClientError("Forbidden: nope", "FORBIDDEN", 403);
    });
    expect(outbox.get().entries[0]!.status).toBe("failed");
    outbox.retry(entry.id);
    expect(outbox.get().entries[0]).toMatchObject({ status: "pending", message: null });
    outbox.discard(entry.id);
    expect(outbox.get().entries).toHaveLength(0);
  });

  it("keeps the queue on the phone per user and never restores 'sending'", async () => {
    await outbox.load("user-1");
    outbox.enqueue({ title: "a", subtitle: "", operation: decision("e1") });
    let release: () => void = () => undefined;
    const pending = outbox.run(
      () =>
        new Promise<void>((_, reject) => {
          release = () => reject(offlineError());
        }),
    );
    // Mid-send: the in-memory status is "syncing".
    expect(outbox.get().entries[0]!.status).toBe("syncing");
    outbox.unload();
    await outbox.load("user-2");
    expect(outbox.get().entries).toHaveLength(0);
    release();
    await pending;
    outbox.unload();
    await outbox.load("user-1");
    const restored: readonly OutboxEntry[] = outbox.get().entries;
    expect(restored).toHaveLength(1);
    expect(restored[0]!.status).toBe("pending");
  });

  it("runs only one sync at a time", async () => {
    await outbox.load("user-1");
    outbox.enqueue({ title: "a", subtitle: "", operation: decision("e1") });
    const handler = jest.fn(async () => undefined);
    const [a, b] = await Promise.all([outbox.run(handler), outbox.run(handler)]);
    expect(handler).toHaveBeenCalledTimes(1);
    expect(a).toEqual(b);
  });

  it("saves progress reported by the handler so a retry continues", async () => {
    await outbox.load("user-1");
    outbox.enqueue({ title: "a", subtitle: "", operation: decision("e1") });
    await outbox.run(async (entry, progress) => {
      progress({ ...(entry.operation as Extract<OutboxOperation, { kind: "expense.decision" }>), comment: "x" });
      throw offlineError();
    });
    const op = outbox.get().entries[0]!.operation;
    expect(op.kind === "expense.decision" && op.comment).toBe("x");
  });
});

describe("classifySyncError", () => {
  it("keeps work pending for connection, busy and sign-in problems", () => {
    expect(classifySyncError(offlineError())).toMatchObject({ status: "pending", stop: true });
    expect(classifySyncError(new ApiClientError("x", "SERVER", 503))).toMatchObject({
      status: "pending",
      stop: true,
    });
    expect(classifySyncError(new ApiClientError("x", "RATE", 429))).toMatchObject({
      status: "pending",
      stop: true,
    });
    expect(classifySyncError(new SessionExpiredError())).toMatchObject({
      status: "pending",
      stop: true,
    });
  });

  it("explains rejections in plain words", () => {
    const done = classifySyncError(
      new ApiClientError("Conflict: this approval decision is already complete", "CONFLICT", 409),
    );
    expect(done).toMatchObject({ status: "conflict", stop: false });
    expect(done.message).toMatch(/different decision/);
    expect(classifySyncError(new ApiClientError("Not found: x", "NOT_FOUND", 404)).message).toMatch(
      /no longer exists/,
    );
    expect(
      classifySyncError(new ApiClientError("Validation error: amount is required", "BAD", 400))
        .message,
    ).toBe("amount is required");
  });
});

describe("saved responses", () => {
  it("keeps a copy per user and clears it on sign-out", async () => {
    await writeCachedResponse("u1", "/a", { n: 1 }, 1000);
    await writeCachedResponse("u2", "/a", { n: 2 }, 2000);
    expect(peekCachedResponse("u1", "/a")).toEqual({ payload: { n: 1 }, fetchedAt: 1000 });

    // Survives an app restart (memory mirror gone, disk copy remains).
    resetCacheMemoryForTests();
    expect(peekCachedResponse("u1", "/a")).toBeNull();
    expect(await readCachedResponse("u1", "/a")).toEqual({ payload: { n: 1 }, fetchedAt: 1000 });

    await clearUserCache("u1");
    expect(await readCachedResponse("u1", "/a")).toBeNull();
    expect(await readCachedResponse("u2", "/a")).toEqual({ payload: { n: 2 }, fetchedAt: 2000 });
  });
});

describe("connectivity", () => {
  it("goes offline on a failed request and back online on any response", () => {
    expect(connectivity.get().online).toBe(true);
    connectivity.reportUnreachable();
    expect(connectivity.get().online).toBe(false);
    connectivity.reportReachable(5000);
    expect(connectivity.get()).toMatchObject({ online: true, lastContactAt: 5000 });
  });

  it("treats a reconnected device as worth retrying", () => {
    connectivity.reportDevice(false);
    expect(connectivity.get().online).toBe(false);
    connectivity.reportUnreachable();
    connectivity.reportDevice(true);
    expect(connectivity.get().online).toBe(true);
  });
});

describe("outbox handler: decisions", () => {
  it("sends approve and reject with the revision they were made on", async () => {
    const request = jest.fn(async () => ({}));
    const handler = createOutboxHandler(request as never, "user-1");
    const base: OutboxEntry = {
      id: "x",
      createdAt: 0,
      status: "syncing",
      attempts: 1,
      lastAttemptAt: 0,
      message: null,
      title: "",
      subtitle: "",
      operation: decision("e1"),
    };
    await handler(base, () => undefined);
    await handler(
      {
        ...base,
        operation: { ...(base.operation as never as object), decision: "reject", comment: "Too high" } as OutboxOperation,
      },
      () => undefined,
    );
    expect(request).toHaveBeenNthCalledWith(1, expect.stringMatching(/\/e1\/approve$/), {
      method: "POST",
      body: { approvalRoundId: "round-1", expenseRevisionNumber: 2 },
    });
    expect(request).toHaveBeenNthCalledWith(2, expect.stringMatching(/\/e1\/reject$/), {
      method: "POST",
      body: { approvalRoundId: "round-1", expenseRevisionNumber: 2, comment: "Too high" },
    });
  });
});
