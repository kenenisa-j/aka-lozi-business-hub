import { ApiClientError } from "@/services/api-client";
import { buildBatchBody, buildBatchCall, emptyDraft, findQueuedBatch, type BatchDraft } from "@/features/production/model";
import { draftStore } from "@/features/production/draft-store";
import { sendOrQueue } from "@/features/procurement/api";
import { connectivity } from "@/offline/connectivity";
import { createMemoryStore, setStoreForTests } from "@/offline/kv";
import { createOutboxHandler } from "@/offline/handlers";
import { outbox } from "@/offline/outbox";

jest.mock("@/offline/SyncEngine", () => ({ syncNow: jest.fn(async () => undefined) }));

const ID = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";

function makeDraft(id = ID, containers = "40"): BatchDraft {
  return {
    ...emptyDraft(id, "2026-12-19", "Abebe"),
    materials: { peanuts: "10" },
    outputs: { p1: { containers, weightKg: "10" } },
  };
}
const makeCall = (id = ID, complete = true, containers = "40") =>
  buildBatchCall("biz-1", buildBatchBody(makeDraft(id, containers), complete));

const goOffline = () => connectivity.reportDevice(false);
const goOnline = () => {
  connectivity.reportDevice(true);
  connectivity.reportReachable();
};

beforeEach(async () => {
  setStoreForTests(createMemoryStore());
  outbox.resetForTests();
  connectivity.resetForTests();
  draftStore.resetForTests();
  await outbox.load("user-1");
});

describe("the draft on the phone", () => {
  it("is saved after every change and survives a restart", async () => {
    await draftStore.load("user-1");
    draftStore.start(makeDraft());
    draftStore.update((d) => ({ ...d, notes: "second pass" }));
    await new Promise((r) => setTimeout(r, 0));
    draftStore.resetForTests(); // the app was closed
    await draftStore.load("user-1");
    expect(draftStore.get().draft?.notes).toBe("second pass");
    expect(draftStore.get().draft?.clientBatchId).toBe(ID);
  });

  it("is not shared with another user", async () => {
    await draftStore.load("user-1");
    draftStore.start(makeDraft());
    await new Promise((r) => setTimeout(r, 0));
    draftStore.resetForTests();
    await draftStore.load("user-2");
    expect(draftStore.get().draft).toBeNull();
  });
});

describe("completing a batch offline", () => {
  it("keeps it on the phone, waiting, and never calls AKA LOZI", async () => {
    goOffline();
    const request = jest.fn();
    const { call, display } = makeCall();
    const outcome = await sendOrQueue(request as never, call, display);
    expect(outcome.kind).toBe("queued");
    expect(request).not.toHaveBeenCalled();
    const [entry] = outbox.get().entries;
    expect(entry?.status).toBe("pending");
    expect(findQueuedBatch(outbox.get().entries, ID)?.body.complete).toBe(true);
  });

  it("survives an app restart", async () => {
    goOffline();
    const { call, display } = makeCall();
    await sendOrQueue(jest.fn() as never, call, display);
    outbox.resetForTests();
    expect(outbox.get().entries).toHaveLength(0);
    await outbox.load("user-1");
    expect(findQueuedBatch(outbox.get().entries, ID)).not.toBeNull();
  });

  it("is sent with the same batch id when the connection returns", async () => {
    goOffline();
    const { call, display } = makeCall();
    await sendOrQueue(jest.fn() as never, call, display);
    goOnline();
    const request = jest.fn(async () => ({ batch: {}, replayed: false }));
    const result = await outbox.run(createOutboxHandler(request as never, "user-1"));
    expect(result.sent).toBe(1);
    const [path, init] = request.mock.calls[0] as unknown as [string, { body: { clientBatchId: string }; headers: Record<string, string> }];
    expect(path).toBe("/api/v1/businesses/biz-1/production");
    expect(init.body.clientBatchId).toBe(ID);
    expect(init.headers["Idempotency-Key"]).toBe(ID);
    expect(outbox.get().entries).toHaveLength(0);
  });

  it("a reply lost on the way is retried with the same id, so it is never completed twice", async () => {
    goOnline();
    const { call, display } = makeCall();
    const dropped = jest.fn(async () => {
      throw new ApiClientError("offline", "NETWORK_ERROR", null);
    });
    expect((await sendOrQueue(dropped as never, call, display)).kind).toBe("queued");
    const retry = jest.fn(async () => ({ batch: {}, replayed: true }));
    await outbox.run(createOutboxHandler(retry as never, "user-1"));
    const a = (dropped.mock.calls[0] as unknown as [string, { body: { clientBatchId: string } }])[1];
    const b = (retry.mock.calls[0] as unknown as [string, { body: { clientBatchId: string } }])[1];
    expect(b.body.clientBatchId).toBe(a.body.clientBatchId);
  });
});

describe("a stock conflict when the batch reaches AKA LOZI", () => {
  async function queueAndRefuse() {
    goOffline();
    const { call, display } = makeCall(ID, true, "400");
    await sendOrQueue(jest.fn() as never, call, display);
    goOnline();
    const refuse = jest.fn(async () => {
      throw new ApiClientError("Conflict: only 2 of Raw peanuts in stock", "CONFLICT", 409);
    });
    await outbox.run(createOutboxHandler(refuse as never, "user-1"));
    return refuse;
  }

  it("keeps the batch as 'needs attention' with the quantities exactly as entered", async () => {
    await queueAndRefuse();
    const [entry] = outbox.get().entries;
    expect(entry?.status).toBe("conflict");
    expect(entry?.message).toMatch(/only 2 of Raw peanuts/);
    const queued = findQueuedBatch(outbox.get().entries, ID);
    expect(queued?.body.outputs[0]?.containers).toBe("400");
    expect(queued?.body.materials[0]?.quantity).toBe("10");
  });

  it("is not retried on its own, only when the user chooses to", async () => {
    const refuse = await queueAndRefuse();
    await outbox.run(createOutboxHandler(refuse as never, "user-1"));
    expect(refuse).toHaveBeenCalledTimes(1);
    const [entry] = outbox.get().entries;
    outbox.retry(entry!.id);
    const accept = jest.fn(async () => ({ batch: {}, replayed: false }));
    expect((await outbox.run(createOutboxHandler(accept as never, "user-1"))).sent).toBe(1);
    expect(outbox.get().entries).toHaveLength(0);
  });

  it("a refusal while online is thrown, not queued as if it were saved", async () => {
    goOnline();
    const { call, display } = makeCall();
    const refuse = jest.fn(async () => {
      throw new ApiClientError("Conflict: only 2 in stock", "CONFLICT", 409);
    });
    await expect(sendOrQueue(refuse as never, call, display)).rejects.toThrow(/only 2/);
    expect(outbox.get().entries).toHaveLength(0);
  });
});
