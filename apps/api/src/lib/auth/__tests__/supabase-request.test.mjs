import assert from "node:assert/strict";
import test from "node:test";

import {
  ApiError,
  requireAuthenticatedActor,
} from "../supabase-request.ts";

const VALID_USER_ID = "11111111-1111-4111-8111-111111111111";

function configureSupabase(t) {
  const previousUrl = process.env.SUPABASE_URL;
  const previousAnonKey = process.env.SUPABASE_ANON_KEY;
  process.env.SUPABASE_URL = "https://auth.example.invalid/";
  process.env.SUPABASE_ANON_KEY = "test-anon-key";
  t.after(() => {
    if (previousUrl === undefined) delete process.env.SUPABASE_URL;
    else process.env.SUPABASE_URL = previousUrl;
    if (previousAnonKey === undefined) delete process.env.SUPABASE_ANON_KEY;
    else process.env.SUPABASE_ANON_KEY = previousAnonKey;
  });
}

test("requires a bearer token before contacting Supabase", async (t) => {
  configureSupabase(t);
  let fetchCalled = false;
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async () => {
    fetchCalled = true;
    return Response.json({ id: VALID_USER_ID });
  };
  t.after(() => {
    globalThis.fetch = originalFetch;
  });

  await assert.rejects(
    requireAuthenticatedActor(new Request("https://api.example.invalid/")),
    (error) => error instanceof ApiError && error.status === 401,
  );
  assert.equal(fetchCalled, false);
});

test("maps invalid and expired Supabase tokens to 401", async (t) => {
  configureSupabase(t);
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async () => new Response(null, { status: 401 });
  t.after(() => {
    globalThis.fetch = originalFetch;
  });

  await assert.rejects(
    requireAuthenticatedActor(
      new Request("https://api.example.invalid/", {
        headers: { authorization: "Bearer expired-token" },
      }),
    ),
    (error) => error instanceof ApiError && error.status === 401,
  );
});

test("returns only an identity verified by Supabase Auth", async (t) => {
  configureSupabase(t);
  const originalFetch = globalThis.fetch;
  let requestedUrl;
  let requestedInit;
  globalThis.fetch = async (input, init) => {
    requestedUrl = String(input);
    requestedInit = init;
    return Response.json({ id: VALID_USER_ID });
  };
  t.after(() => {
    globalThis.fetch = originalFetch;
  });

  const actor = await requireAuthenticatedActor(
    new Request("https://api.example.invalid/", {
      headers: { authorization: "Bearer verified-token" },
    }),
  );

  assert.equal(actor.userId, VALID_USER_ID);
  assert.match(actor.requestId, /^[0-9a-f-]{36}$/i);
  assert.equal(requestedUrl, "https://auth.example.invalid/auth/v1/user");
  assert.equal(requestedInit.headers.apikey, "test-anon-key");
  assert.equal(requestedInit.headers.authorization, "Bearer verified-token");
  assert.equal(requestedInit.cache, "no-store");
});

test("fails closed when Supabase is unavailable or returns an invalid identity", async (t) => {
  configureSupabase(t);
  const originalFetch = globalThis.fetch;
  t.after(() => {
    globalThis.fetch = originalFetch;
  });

  globalThis.fetch = async () => {
    throw new Error("network unavailable");
  };
  await assert.rejects(
    requireAuthenticatedActor(
      new Request("https://api.example.invalid/", {
        headers: { authorization: "Bearer token" },
      }),
    ),
    (error) => error instanceof ApiError && error.status === 503,
  );

  globalThis.fetch = async () => Response.json({ id: "not-a-uuid" });
  await assert.rejects(
    requireAuthenticatedActor(
      new Request("https://api.example.invalid/", {
        headers: { authorization: "Bearer token" },
      }),
    ),
    (error) => error instanceof ApiError && error.status === 401,
  );
});
