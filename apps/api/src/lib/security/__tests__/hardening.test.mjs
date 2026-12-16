import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import {
  validateDatabaseConfig,
  validateSupabaseConfig,
} from "../../config/env.ts";
import {
  InvalidJsonBodyError,
  PayloadTooLargeError,
  readJsonBodyStreamWithLimit,
} from "../body-limit.ts";
import {
  checkSlidingWindowRateLimit,
  resolveClientIdentifier,
} from "../rate-limit.ts";

test("rate limiter prunes expired buckets, enforces maxBuckets, and never disables limiting", () => {
  const buckets = new Map();

  // Fill up to maxBuckets = 3 with expired entries
  assert.equal(
    checkSlidingWindowRateLimit(buckets, "ip-1", 2, {
      maxBuckets: 3,
      windowMs: 1000,
      now: 1000,
    }).allowed,
    true,
  );
  assert.equal(
    checkSlidingWindowRateLimit(buckets, "ip-2", 2, {
      maxBuckets: 3,
      windowMs: 1000,
      now: 1000,
    }).allowed,
    true,
  );
  assert.equal(
    checkSlidingWindowRateLimit(buckets, "ip-3", 2, {
      maxBuckets: 3,
      windowMs: 10_000,
      now: 1000,
    }).allowed,
    true,
  );

  // At t=2500, ip-1 and ip-2 are expired; inserting ip-4 prunes them
  assert.equal(
    checkSlidingWindowRateLimit(buckets, "ip-4", 2, {
      maxBuckets: 3,
      windowMs: 10_000,
      now: 2500,
    }).allowed,
    true,
  );
  assert.equal(buckets.has("ip-1"), false);
  assert.equal(buckets.has("ip-2"), false);
  assert.equal(buckets.has("ip-3"), true);
  assert.equal(buckets.has("ip-4"), true);

  // Fill ip-4 to its limit (2) and verify 3rd request is still rejected even when full
  assert.equal(
    checkSlidingWindowRateLimit(buckets, "ip-4", 2, {
      maxBuckets: 3,
      windowMs: 10_000,
      now: 2600,
    }).allowed,
    true,
  );
  const blocked = checkSlidingWindowRateLimit(buckets, "ip-4", 2, {
    maxBuckets: 3,
    windowMs: 10_000,
    now: 2700,
  });
  assert.equal(blocked.allowed, false);
  assert.ok(blocked.retryAfterSec >= 1);
});

test("resolveClientIdentifier ignores spoofed X-Forwarded-For unless TRUSTED_PROXY_HEADERS is enabled", () => {
  const spoofedHeaders = new Headers({
    "x-forwarded-for": "203.0.113.99, 10.0.0.5",
    "x-real-ip": "198.51.100.44",
  });

  assert.equal(
    resolveClientIdentifier(spoofedHeaders, { trustedProxyHeaders: false }),
    "untrusted-proxy-client",
  );

  assert.equal(
    resolveClientIdentifier(
      new Headers({ "x-forwarded-for": "1.2.3.4, 198.51.100.10" }),
      { trustedProxyHeaders: true },
    ),
    "198.51.100.10",
  );
});

test("readJsonBodyStreamWithLimit rejects oversized chunked streams with 413 without buffering entire body", async () => {
  let chunksProduced = 0;
  const oversizedStream = new ReadableStream({
    pull(controller) {
      chunksProduced += 1;
      controller.enqueue(new Uint8Array(64).fill(65)); // 64 bytes per chunk
      if (chunksProduced >= 100) {
        controller.close();
      }
    },
  });

  // No Content-Length header (simulates chunked transfer)
  const req = new Request("http://localhost/api/test", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: oversizedStream,
    duplex: "half",
  });

  await assert.rejects(
    () => readJsonBodyStreamWithLimit(req, 128),
    (err) => err instanceof PayloadTooLargeError && err.status === 413,
  );
  assert.ok(chunksProduced < 10, "stream should abort early once 128 bytes exceeded");

  const invalidJsonReq = new Request("http://localhost/api/test", {
    method: "POST",
    body: "{not-json",
  });
  await assert.rejects(
    () => readJsonBodyStreamWithLimit(invalidJsonReq, 1024),
    (err) => err instanceof InvalidJsonBodyError && err.status === 400,
  );

  const invalidLenReq = new Request("http://localhost/api/test", {
    method: "POST",
    headers: { "content-length": "not-a-number" },
    body: JSON.stringify({ ok: true }),
  });
  await assert.rejects(
    () => readJsonBodyStreamWithLimit(invalidLenReq, 1024),
    (err) => err instanceof InvalidJsonBodyError && err.status === 400,
  );

  const validReq = new Request("http://localhost/api/test", {
    method: "POST",
    body: JSON.stringify({ ok: true }),
  });
  const parsed = await readJsonBodyStreamWithLimit(validReq, 1024);
  assert.deepEqual(parsed, { ok: true });
});

test("validateSupabaseConfig enforces HTTPS and rejects localhost/loopback in production", () => {
  assert.throws(
    () =>
      validateSupabaseConfig({
        NODE_ENV: "production",
        SUPABASE_URL: "http://127.0.0.1:55433",
        SUPABASE_ANON_KEY: "test-key",
      }),
    /https/i,
  );

  assert.throws(
    () =>
      validateSupabaseConfig({
        NODE_ENV: "production",
        SUPABASE_URL: "https://localhost:55433",
        SUPABASE_ANON_KEY: "test-key",
      }),
    /localhost|loopback/i,
  );

  assert.throws(
    () =>
      validateSupabaseConfig({
        NODE_ENV: "production",
        SUPABASE_URL: "not-a-url",
        SUPABASE_ANON_KEY: "test-key",
      }),
    /valid URL/i,
  );

  const validProd = validateSupabaseConfig({
    NODE_ENV: "production",
    SUPABASE_URL: "https://example.supabase.co/",
    SUPABASE_ANON_KEY: "anon-key",
  });
  assert.equal(validProd.url, "https://example.supabase.co");

  const validDev = validateSupabaseConfig({
    NODE_ENV: "development",
    SUPABASE_URL: "http://127.0.0.1:55433",
    SUPABASE_ANON_KEY: "aka-lozi-test-anon-key",
  });
  assert.equal(validDev.url, "http://127.0.0.1:55433");
});

test("validateDatabaseConfig rejects DATABASE_SSL=disable in production and allows it in test", () => {
  assert.throws(
    () =>
      validateDatabaseConfig({
        NODE_ENV: "production",
        DATABASE_URL: "postgresql://user:pass@db.example.com:5432/app",
        DATABASE_SSL: "disable",
      }),
    /DATABASE_SSL=disable is forbidden/i,
  );

  const prodCfg = validateDatabaseConfig({
    NODE_ENV: "production",
    DATABASE_URL: "postgresql://user:pass@db.example.com:5432/app",
  });
  assert.equal(prodCfg.ssl, "require");

  const testCfg = validateDatabaseConfig({
    NODE_ENV: "test",
    DATABASE_URL: "postgresql://user:pass@127.0.0.1:55432/aka_lozi_integration",
    DATABASE_SSL: "disable",
  });
  assert.equal(testCfg.ssl, false);
});

test("middleware and readiness route preserve CORS allowlist, Access-Control-Max-Age, and 503 readiness contract", () => {
  const middlewareSrc = fs.readFileSync(
    path.resolve("src/middleware.ts"),
    "utf8",
  );
  assert.match(middlewareSrc, /ALLOWED_ORIGINS/);
  assert.match(middlewareSrc, /Access-Control-Max-Age/);
  assert.match(middlewareSrc, /isAllowedOrigin && origin/);
  assert.doesNotMatch(middlewareSrc, /Access-Control-Allow-Origin",\s*"\*"/);

  const readySrc = fs.readFileSync(
    path.resolve("src/app/api/health/ready/route.ts"),
    "utf8",
  );
  assert.match(readySrc, /validateSupabaseConfig/);
  assert.match(readySrc, /status: ready \? 200 : 503/);
});
