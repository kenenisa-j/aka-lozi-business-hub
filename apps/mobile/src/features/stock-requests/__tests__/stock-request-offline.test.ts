import { ApiClientError } from "@/services/api-client";
import { buildRequestBody, buildRequestCall, emptyDraft, findQueuedRequest, type RequestDraft } from "@/features/stock-requests/model";
import { requestDraftStore } from "@/features/stock-requests/draft-store";
import { sendOrQueue } from "@/features/procurement/api";
import { connectivity } from "@/offline/connectivity";
import { createMemoryStore, setStoreForTests } from "@/offline/kv";
import { createOutboxHandler } from "@/offline/handlers";
import { outbox } from "@/offline/outbox";

jest.mock("@/offline/SyncEngine", () => ({ syncNow: jest.fn(async () => undefined) }));

const ID = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";

function makeDraft(id = ID, quantity = "20"): RequestDraft {
  return {
    ...emptyDraft(id, "2026-12-19"),
    reason: "Need more peanuts",
    items: [{ inventoryItemId: "peanuts", name: "Raw peanuts", category: "peanuts", unit: "kg", quantity }],
  };
}
const makeCall = (id = ID, quantity = "20") => buildRequestCall("biz-1", buildRequestBody(makeDraft(id, quantity), true));

const goOffline = () => connectivity.reportDevice(false);
const goOnline = () => {
  connectivity.reportDevice(true);
  connectivity.reportReachable();
};

beforeEach(async () => {
  setStoreForTests(createMemoryStore());
  outbox.resetForTests();
  connectivity.resetForTests();
  requestDraftStore.resetForTests();
  await outbox.load("operator-1");
});

describe("the draft on the phone", () => {
  it("is saved after every change and survives a restart", async () => {
    await requestDraftStore.load("operator-1");
    requestDraftStore.start(makeDraft());
    requestDraftStore.update((d) => ({ ...d, notes: "second thought" }));
    await new Promise((r) => setTimeout(r, 0));
    requestDraftStore.resetForTests(); // the app was closed
    await requestDraftStore.load("operator-1");
    expect(requestDraftStore.get().draft?.notes).toBe("second thought");
    expect(requestDraftStore.get().draft?.clientRequestId).toBe(ID);
  });

  it("belongs to one person only", async () => {
    await requestDraftStore.load("operator-1");
    requestDraftStore.start(makeDraft());
    await new Promise((r) => setTimeout(r, 0));
    requestDraftStore.resetForTests();
    await requestDraftStore.load("operator-2");
    expect(requestDraftStore.get().draft).toBeNull();
  });
});

describe("submitting a request offline", () => {
  it("keeps it on the phone, unsent, and does not call AKA LOZI", async () => {
    goOffline();
    const request = jest.fn();
    const { call, display } = makeCall();
    const outcome = await sendOrQueue(request as never, call, display);
    expect(outcome.kind).toBe("queued");
    expect(request).not.toHaveBeenCalled();
    expect(outbox.get().entries[0]?.status).toBe("pending");
    expect(findQueuedRequest(outbox.get().entries, ID)?.body.submit).toBe(true);
  });

  it("survives an app restart", async () => {
    goOffline();
    const { call, display } = makeCall();
    await sendOrQueue(jest.fn() as never, call, display);
    outbox.resetForTests();
    expect(outbox.get().entries).toHaveLength(0);
    await outbox.load("operator-1");
    expect(findQueuedRequest(outbox.get().entries, ID)).not.toBeNull();
  });

  it("is sent with the same request id when the connection returns", async () => {
    goOffline();
    const { call, display } = makeCall();
    await sendOrQueue(jest.fn() as never, call, display);
    goOnline();
    const request = jest.fn(async () => ({ request: {}, replayed: false }));
    const result = await outbox.run(createOutboxHandler(request as never, "operator-1"));
    expect(result.sent).toBe(1);
    const [path, init] = request.mock.calls[0] as unknown as [string, { body: { clientRequestId: string }; headers: Record<string, string> }];
    expect(path).toBe("/api/v1/businesses/biz-1/stock-requests");
    expect(init.body.clientRequestId).toBe(ID);
    expect(init.headers["Idempotency-Key"]).toBe(ID);
    expect(outbox.get().entries).toHaveLength(0);
  });

  it("a reply lost on the way is retried with the same id, so it cannot be sent twice", async () => {
    goOnline();
    const { call, display } = makeCall();
    const dropped = jest.fn(async () => {
      throw new ApiClientError("offline", "NETWORK_ERROR", null);
    });
    expect((await sendOrQueue(dropped as never, call, display)).kind).toBe("queued");
    const retry = jest.fn(async () => ({ request: {}, replayed: true }));
    await outbox.run(createOutboxHandler(retry as never, "operator-1"));
    const a = (dropped.mock.calls[0] as unknown as [string, { body: { clientRequestId: string } }])[1];
    const b = (retry.mock.calls[0] as unknown as [string, { body: { clientRequestId: string } }])[1];
    expect(b.body.clientRequestId).toBe(a.body.clientRequestId);
  });
});

describe("a conflict when the request reaches AKA LOZI", () => {
  async function queueAndRefuse() {
    goOffline();
    const { call, display } = makeCall(ID, "500");
    await sendOrQueue(jest.fn() as never, call, display);
    goOnline();
    const refuse = jest.fn(async () => {
      throw new ApiClientError("Conflict: Raw peanuts cannot be requested", "CONFLICT", 409);
    });
    await outbox.run(createOutboxHandler(refuse as never, "operator-1"));
    return refuse;
  }

  it("is kept as 'needs attention' with the quantities exactly as entered, never dropped", async () => {
    await queueAndRefuse();
    const [entry] = outbox.get().entries;
    expect(entry?.status).toBe("conflict");
    expect(entry?.message).toMatch(/cannot be requested/);
    expect(findQueuedRequest(outbox.get().entries, ID)?.body.items[0]?.quantity).toBe("500");
  });

  it("is retried only when the operator chooses to", async () => {
    const refuse = await queueAndRefuse();
    await outbox.run(createOutboxHandler(refuse as never, "operator-1"));
    expect(refuse).toHaveBeenCalledTimes(1);
    outbox.retry(outbox.get().entries[0]!.id);
    const accept = jest.fn(async () => ({ request: {}, replayed: false }));
    expect((await outbox.run(createOutboxHandler(accept as never, "operator-1"))).sent).toBe(1);
    expect(outbox.get().entries).toHaveLength(0);
  });

  it("a refusal while online is thrown and nothing is queued as if it were sent", async () => {
    goOnline();
    const { call, display } = makeCall();
    const refuse = jest.fn(async () => {
      throw new ApiClientError("Conflict: Raw peanuts cannot be requested", "CONFLICT", 409);
    });
    await expect(sendOrQueue(refuse as never, call, display)).rejects.toThrow(/cannot be requested/);
    expect(outbox.get().entries).toHaveLength(0);
  });
});
