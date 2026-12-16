import assert from "node:assert/strict";
import postgres from "postgres";
import { assertDisposableIntegrationTarget } from "../db-safety.mjs";

export function createIntegrationSql() {
  const testDbUrl = process.env.TEST_DATABASE_URL;
  const confirmToken = process.env.AKA_LOZI_INTEGRATION_CONFIRM;
  assertDisposableIntegrationTarget(testDbUrl, confirmToken);
  return {
    sql: postgres(testDbUrl, { max: 4 }),
    testDbUrl,
    confirmToken,
  };
}

export async function apiRequest(
  baseUrl,
  path,
  { method = "GET", token = null, body = undefined, headers = {} } = {},
) {
  const reqHeaders = new Headers(headers);
  if (token) {
    reqHeaders.set("Authorization", `Bearer ${token}`);
  }
  if (body !== undefined && !reqHeaders.has("Content-Type")) {
    reqHeaders.set("Content-Type", "application/json");
  }

  const response = await fetch(`${baseUrl}${path}`, {
    method,
    headers: reqHeaders,
    body:
      body === undefined
        ? undefined
        : typeof body === "string"
          ? body
          : JSON.stringify(body),
  });

  const text = await response.text();
  let json = null;
  try {
    json = text ? JSON.parse(text) : null;
  } catch {
    json = null;
  }

  return { status: response.status, json, text };
}

export async function registerTestUser(
  baseUrl,
  { email, password, fullName, phone },
) {
  const res = await apiRequest(baseUrl, "/api/auth/register", {
    method: "POST",
    body: { email, password, fullName, ...(phone ? { phone } : {}) },
  });
  assert.equal(
    res.status,
    201,
    `Expected 201 on register for ${email}, got ${res.status}: ${res.text}`,
  );
  assert.equal(res.json?.ok, true);
  assert.ok(res.json?.data?.user?.id);
  assert.ok(res.json?.data?.session?.accessToken);

  return {
    user: res.json.data.user,
    profile: res.json.data.profile,
    accessToken: res.json.data.session.accessToken,
    refreshToken: res.json.data.session.refreshToken,
  };
}

/**
 * Narrowly cleans up only test-created profiles and auth.users rows by explicit ID.
 * Will fail cleanly if any user is referenced by immutable business/audit records.
 */
export async function cleanupAuthUsersByIds(sql, userIds) {
  if (!userIds || userIds.length === 0) return;
  await sql`DELETE FROM public.profiles WHERE id = ANY(${sql.array(userIds, "uuid")})`;
  await sql`DELETE FROM auth.users WHERE id = ANY(${sql.array(userIds, "uuid")})`;
}
