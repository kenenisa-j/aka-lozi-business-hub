import { ApiClientError } from "@/services/api-client";
import { buildClosingBody, buildClosingCall, buildHandoverBody, buildHandoverCall, emptyClosingDraft, emptyHandoverDraft, queuedClosings, queuedHandovers } from "@/features/cash/model";
import { closingDrafts, handoverDrafts } from "@/features/cash/drafts";
import { sendOrQueue } from "@/features/procurement/api";
import { connectivity } from "@/offline/connectivity";
import { createMemoryStore, setStoreForTests } from "@/offline/kv";
import { createOutboxHandler } from "@/offline/handlers";
import { outbox } from "@/offline/outbox";

jest.mock("@/offline/SyncEngine", () => ({ syncNow: jest.fn(async () => undefined) }));

const CID = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const HID = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
const closingCall = () => buildClosingCall("biz-1", buildClosingBody({ ...emptyClosingDraft(CID, "2026-12-19"), countedCash: "1850" }, true));
const handoverCall = () => buildHandoverCall("biz-1", buildHandoverBody({ ...emptyHandoverDraft(HID, "2026-12-19T10:00:00Z"), receivingFounderId: "f1", receivingFounderName: "F", amount: "500" }, true));
const goOffline = () => connectivity.reportDevice(false);
const goOnline = () => {
  connectivity.reportDevice(true);
  connectivity.reportReachable();
};

beforeEach(async () => {
  setStoreForTests(createMemoryStore());
  outbox.resetForTests();
  connectivity.resetForTests();
  closingDrafts.store.resetForTests();
  handoverDrafts.store.resetForTests();
  await outbox.load("operator-1");
});

describe("drafts on the phone", () => {
  it("a closing draft survives a restart and is not shared", async () => {
    await closingDrafts.store.load("operator-1");
    closingDrafts.store.start({ ...emptyClosingDraft(CID, "2026-12-19"), countedCash: "1850" });
    await new Promise((r) => setTimeout(r, 0));
    closingDrafts.store.resetForTests();
    await closingDrafts.store.load("operator-1");
    expect(closingDrafts.store.get().draft?.countedCash).toBe("1850");
    closingDrafts.store.resetForTests();
    await closingDrafts.store.load("operator-2");
    expect(closingDrafts.store.get().draft).toBeNull();
  });
  it("a handover draft survives a restart", async () => {
    await handoverDrafts.store.load("operator-1");
    handoverDrafts.store.start({ ...emptyHandoverDraft(HID, "2026-12-19T10:00:00Z"), amount: "500" });
    await new Promise((r) => setTimeout(r, 0));
    handoverDrafts.store.resetForTests();
    await handoverDrafts.store.load("operator-1");
    expect(handoverDrafts.store.get().draft?.clientHandoverId).toBe(HID);
  });
});

describe("a closing sent offline", () => {
  it("is kept unsent, survives a restart, and is sent once with its own id", async () => {
    goOffline();
    const { call, display } = closingCall();
    const request = jest.fn();
    expect((await sendOrQueue(request as never, call, display)).kind).toBe("queued");
    expect(request).not.toHaveBeenCalled();
    outbox.resetForTests();
    await outbox.load("operator-1");
    expect(queuedClosings(outbox.get().entries).map((q) => q.id)).toEqual([CID]);
    goOnline();
    const send = jest.fn(async () => ({ closing: {}, replayed: false }));
    expect((await outbox.run(createOutboxHandler(send as never, "operator-1"))).sent).toBe(1);
    const [path, init] = send.mock.calls[0] as unknown as [string, { body: { clientClosingId: string }; headers: Record<string, string> }];
    expect(path).toBe("/api/v1/businesses/biz-1/closings");
    expect(init.body.clientClosingId).toBe(CID);
    expect(init.headers["Idempotency-Key"]).toBe(CID);
    expect(outbox.get().entries).toHaveLength(0);
  });
  it("a refused closing stays on the phone as needing attention, never submitted", async () => {
    goOffline();
    const { call, display } = closingCall();
    await sendOrQueue(jest.fn() as never, call, display);
    goOnline();
    const refuse = jest.fn(async () => {
      throw new ApiClientError("Conflict: this closing was already submitted", "CONFLICT", 409);
    });
    await outbox.run(createOutboxHandler(refuse as never, "operator-1"));
    expect(outbox.get().entries[0]?.status).toBe("conflict");
    expect(queuedClosings(outbox.get().entries)[0]?.body.countedCash).toBe("1850.00");
  });
});

describe("a handover sent offline", () => {
  it("is kept unconfirmed and retried with the same id after a lost reply", async () => {
    goOnline();
    const { call, display } = handoverCall();
    const lost = jest.fn(async () => {
      throw new ApiClientError("offline", "NETWORK_ERROR", null);
    });
    expect((await sendOrQueue(lost as never, call, display)).kind).toBe("queued");
    const retry = jest.fn(async () => ({ handover: {}, replayed: true }));
    await outbox.run(createOutboxHandler(retry as never, "operator-1"));
    const a = (lost.mock.calls[0] as unknown as [string, { body: { clientHandoverId: string } }])[1];
    const b = (retry.mock.calls[0] as unknown as [string, { body: { clientHandoverId: string } }])[1];
    expect(b.body.clientHandoverId).toBe(a.body.clientHandoverId);
    expect(queuedHandovers(outbox.get().entries)).toHaveLength(0);
  });
  it("a refusal while online is thrown and not queued as if it were sent", async () => {
    goOnline();
    const { call, display } = handoverCall();
    const refuse = jest.fn(async () => {
      throw new ApiClientError("Conflict: you can hand over at most 100.00 ETB", "CONFLICT", 409);
    });
    await expect(sendOrQueue(refuse as never, call, display)).rejects.toThrow(/at most 100/);
    expect(outbox.get().entries).toHaveLength(0);
  });
});
