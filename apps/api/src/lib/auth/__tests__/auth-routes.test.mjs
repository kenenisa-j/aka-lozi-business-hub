import assert from "node:assert/strict";
import test from "node:test";
import { ZodError } from "zod";
import { ApiError, toErrorResponsePayload } from "../errors.ts";

function extractBearerToken(authorizationHeader) {
  if (!authorizationHeader) {
    throw new ApiError(
      401,
      "MISSING_AUTH_HEADER",
      "Authorization Bearer token is required",
    );
  }
  const match = /^Bearer\s+(\S+)$/i.exec(authorizationHeader.trim());
  if (!match || !match[1]) {
    throw new ApiError(
      401,
      "INVALID_AUTH_HEADER",
      "Authorization header must use Bearer <token> format",
    );
  }
  return match[1];
}

test("extractBearerToken rejects missing or malformed Authorization headers with 401", () => {
  assert.throws(
    () => extractBearerToken(null),
    (err) => err instanceof ApiError && err.status === 401,
  );
  assert.throws(
    () => extractBearerToken("Basic abc123"),
    (err) => err instanceof ApiError && err.status === 401,
  );
  assert.throws(
    () => extractBearerToken("Bearer   "),
    (err) => err instanceof ApiError && err.status === 401,
  );
  assert.equal(extractBearerToken("Bearer valid.jwt.token"), "valid.jwt.token");
});

test("toErrorResponsePayload maps ApiError, ZodError, and Forbidden errors to expected HTTP status codes", () => {
  const unauth = toErrorResponsePayload(
    new ApiError(401, "INVALID_OR_EXPIRED_TOKEN", "Expired"),
  );
  assert.equal(unauth.status, 401);
  assert.deepEqual(unauth.body, {
    ok: false,
    error: { code: "INVALID_OR_EXPIRED_TOKEN", message: "Expired" },
  });

  const forbidden = toErrorResponsePayload(
    new Error("Forbidden: active business membership required"),
  );
  assert.equal(forbidden.status, 403);
  assert.deepEqual(forbidden.body, {
    ok: false,
    error: {
      code: "FORBIDDEN",
      message: "Forbidden: active business membership required",
    },
  });

  const validation = toErrorResponsePayload(new ZodError([]));
  assert.equal(validation.status, 400);
  assert.equal(validation.body.error.code, "VALIDATION_ERROR");

  const unexpected = toErrorResponsePayload(new Error("Database exploded"));
  assert.equal(unexpected.status, 500);
  assert.equal(unexpected.body.error.code, "INTERNAL_ERROR");
});
