import { ApiClientError } from "@/services/api-client";
import { buildSaleBody, buildSaleCall, findQueuedSale, queuedSale } from "@/features/sales/sale-model";
import { cartStore } from "@/features/sales/cart-store";
import { sendOrQueue } from "@/features/procurement/api";
import { connectivity } from "@/offline/connectivity";
import { createMemoryStore, setStoreForTests } from "@/offline/kv";
import { createOutboxHandler } from "@/offline/handlers";
import { outbox } from "@/offline/outbox";
import type { SellableProduct } from "@/features/sales/model";

jest.mock("@/offline/SyncEngine", () => ({ syncNow: jest.fn(async () => undefined) }));

const product: SellableProduct = {
  id: "p1",
  inventoryItemId: "i1",
  name: "Peanut butter",
  sizeLabel: "250g",
  unitLabel: "jar",
  isActive: true,
  price: "150.00",
  currency: "ETB",
  stockOnHand: "10.000",
};

function makeCall(clientSaleId: string, qty = 2) {
  const body = buildSaleBody({
    clientSaleId,
    paymentMethod: "cash",
    soldAt: new Date("2026-12-19T10:00:00Z"),
    cart: [{ productId: "p1", quantity: qty }],
    products: [product],
  });
  return buildSaleCall("biz-1", body, qty, "300.00");
}

const goOffline = () => {
  connectivity.reportDevice(false);
};
const goOnline = () => {
  connectivity.reportDevice(true);
  connectivity.reportReachable();
};

beforeEach(async () => {
  setStoreForTests(createMemoryStore());
  outbox.resetForTests();
  connectivity.resetForTests();
  cartStore.clear();
  await outbox.load("operator-1");
});

describe("recording a sale offline", () => {
  it("keeps it on the phone, unconfirmed, and does not call the server", async () => {
    goOffline();
    const request = jest.fn();
    const { call, display } = makeCall("11111111-1111-4111-8111-111111111111");
    const outcome = await sendOrQueue(request as never, call, display);
    expect(outcome.kind).toBe("queued");
    expect(request).not.toHaveBeenCalled();
    const [entry] = outbox.get().entries;
    expect(entry?.status).toBe("pending");
    expect(queuedSale(entry!)?.totalAmount).toBe("300.00");
  });

  it("survives an app restart", async () => {
    goOffline();
    const { call, display } = makeCall("22222222-2222-4222-8222-222222222222");
    await sendOrQueue(jest.fn() as never, call, display);
    // restart: the in-memory state is lost, the saved copy is reloaded
    outbox.resetForTests();
    expect(outbox.get().entries).toHaveLength(0);
    await outbox.load("operator-1");
    expect(findQueuedSale(outbox.get().entries, "22222222-2222-4222-8222-222222222222")).not.toBeNull();
  });

  it("sends when the connection returns, with the same sale id, and clears the queue", async () => {
    goOffline();
    const id = "33333333-3333-4333-8333-333333333333";
    const { call, display } = makeCall(id);
    await sendOrQueue(jest.fn() as never, call, display);
    goOnline();
    const request = jest.fn(async () => ({ sale: {}, replayed: false }));
    const result = await outbox.run(createOutboxHandler(request as never, "operator-1"));
    expect(result.sent).toBe(1);
    expect(request).toHaveBeenCalledTimes(1);
    const [path, init] = request.mock.calls[0] as unknown as [string, { body: { clientSaleId: string }; headers: Record<string, string> }];
    expect(path).toBe("/api/v1/businesses/biz-1/sales");
    expect(init.body.clientSaleId).toBe(id);
    expect(init.headers["Idempotency-Key"]).toBe(id);
    expect(outbox.get().entries).toHaveLength(0);
  });

  it("a reply lost on the way is retried with the same id, so it cannot be recorded twice", async () => {
    const id = "44444444-4444-4444-8444-444444444444";
    const { call, display } = makeCall(id);
    const dropped = jest.fn(async () => {
      throw new ApiClientError("offline", "NETWORK_ERROR", null);
    });
    goOnline();
    const outcome = await sendOrQueue(dropped as never, call, display);
    expect(outcome.kind).toBe("queued");
    const retry = jest.fn(async () => ({ sale: {}, replayed: true }));
    await outbox.run(createOutboxHandler(retry as never, "operator-1"));
    const first = (dropped.mock.calls[0] as unknown as [string, { body: { clientSaleId: string } }])[1];
    const second = (retry.mock.calls[0] as unknown as [string, { body: { clientSaleId: string } }])[1];
    expect(second.body.clientSaleId).toBe(first.body.clientSaleId);
  });
});

describe("stock conflict when the sale reaches the server", () => {
  it("is kept for the operator as 'needs attention', never confirmed and never silently dropped", async () => {
    goOffline();
    const id = "55555555-5555-4555-8555-555555555555";
    const { call, display } = makeCall(id, 5);
    await sendOrQueue(jest.fn() as never, call, display);
    goOnline();
    const refuse = jest.fn(async () => {
      throw new ApiClientError("Conflict: only 1.000 of Peanut butter (250g) in stock", "CONFLICT", 409);
    });
    await outbox.run(createOutboxHandler(refuse as never, "operator-1"));
    const [entry] = outbox.get().entries;
    expect(entry?.status).toBe("conflict");
    expect(entry?.message).toMatch(/only 1\.000 of Peanut butter/);
    // quantity and price are exactly what the operator entered
    const queued = queuedSale(entry!);
    expect(queued?.lines).toEqual([{ productId: "p1", quantity: 5, unitPrice: "150.00" }]);
  });

  it("is not retried on its own, only when the operator chooses to", async () => {
    goOffline();
    const { call, display } = makeCall("66666666-6666-4666-8666-666666666666", 5);
    await sendOrQueue(jest.fn() as never, call, display);
    goOnline();
    const refuse = jest.fn(async () => {
      throw new ApiClientError("Conflict: only 1.000 in stock", "CONFLICT", 409);
    });
    await outbox.run(createOutboxHandler(refuse as never, "operator-1"));
    await outbox.run(createOutboxHandler(refuse as never, "operator-1"));
    expect(refuse).toHaveBeenCalledTimes(1);

    const [entry] = outbox.get().entries;
    outbox.retry(entry!.id);
    const accept = jest.fn(async () => ({ sale: {}, replayed: false }));
    const result = await outbox.run(createOutboxHandler(accept as never, "operator-1"));
    expect(result.sent).toBe(1);
    expect(outbox.get().entries).toHaveLength(0);
  });

  it("a refused sale while online is not saved at all", async () => {
    goOnline();
    const { call, display } = makeCall("77777777-7777-4777-8777-777777777777", 50);
    const refuse = jest.fn(async () => {
      throw new ApiClientError("Conflict: only 1.000 in stock", "CONFLICT", 409);
    });
    await expect(sendOrQueue(refuse as never, call, display)).rejects.toBeInstanceOf(ApiClientError);
    expect(outbox.get().entries).toHaveLength(0);
  });
});

describe("one sale id per sale", () => {
  it("reuses the id until the cart changes or the sale is cleared", () => {
    cartStore.setQuantity("p1", 1);
    const first = cartStore.ensureSaleId();
    expect(cartStore.ensureSaleId()).toBe(first);
    cartStore.setPayment("cash");
    expect(cartStore.ensureSaleId()).toBe(first);
    cartStore.clear();
    cartStore.setQuantity("p1", 1);
    expect(cartStore.ensureSaleId()).not.toBe(first);
  });
});
