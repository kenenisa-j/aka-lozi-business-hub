import assert from "node:assert/strict";
import test from "node:test";
import {
  assertReversalWithinRemaining,
  derivePaymentStatus,
  hashCanonicalRequest,
  netPaidMinor,
  normalizePaymentAmount,
} from "../payment-integrity.ts";

test("payment amounts and partial/full reversals use exact minor units", () => {
  assert.equal(normalizePaymentAmount("900"), "900.00");
  assert.equal(derivePaymentStatus(0n, 90000n), "unpaid");
  assert.equal(derivePaymentStatus(30000n, 90000n), "partially_paid");
  assert.equal(derivePaymentStatus(90000n, 90000n), "fully_paid");
  assert.equal(
    netPaidMinor(
      [{ id: "payment-1", amount: "900.00" }],
      [
        { paymentId: "payment-1", amount: "200.00" },
        { paymentId: "payment-1", amount: "300.00" },
      ],
    ),
    40000n,
  );
  assert.equal(
    netPaidMinor(
      [{ id: "payment-1", amount: "900.00" }],
      [{ paymentId: "payment-1", amount: "900.00" }],
    ),
    0n,
  );
});

test("a reversal cannot exceed the remaining amount after earlier reversals", () => {
  assertReversalWithinRemaining("900.00", "500.00", "400.00");
  assert.throws(
    () => assertReversalWithinRemaining("900.00", "500.00", "400.01"),
    /exceeds the unreversed payment amount/,
  );
});

test("idempotency request hashing is stable and bound to actor and payload", () => {
  const first = hashCanonicalRequest({
    operation: "expense_payment.reverse",
    actorUserId: "founder-a",
    paymentId: "payment-1",
    amount: "25.00",
    idempotencyKey: "retry-1",
  });
  const reordered = hashCanonicalRequest({
    idempotencyKey: "retry-1",
    amount: "25.00",
    paymentId: "payment-1",
    actorUserId: "founder-a",
    operation: "expense_payment.reverse",
  });
  const differentActor = hashCanonicalRequest({
    operation: "expense_payment.reverse",
    actorUserId: "founder-b",
    paymentId: "payment-1",
    amount: "25.00",
    idempotencyKey: "retry-1",
  });
  const differentPayload = hashCanonicalRequest({
    operation: "expense_payment.reverse",
    actorUserId: "founder-a",
    paymentId: "payment-1",
    amount: "26.00",
    idempotencyKey: "retry-1",
  });

  assert.equal(first, reordered);
  assert.notEqual(first, differentActor);
  assert.notEqual(first, differentPayload);
});
