import assert from "node:assert/strict";
import crypto from "node:crypto";
import test from "node:test";
import {
  apiRequest,
  cleanupAuthUsersByIds,
  createIntegrationSql,
  registerTestUser,
} from "./helpers/http-auth.mjs";
import { startMockGoTrueServer } from "./mock-gotrue-server.mjs";

const apiBaseUrl = process.env.TEST_API_BASE_URL;
const mockGoTruePort = Number(process.env.TEST_GOTRUE_PORT || "55433");

test("Phase A: authentication and session lifecycle end-to-end", async (t) => {
  if (!apiBaseUrl) {
    throw new Error("TEST_API_BASE_URL is required (e.g. http://127.0.0.1:3000)");
  }

  const { sql, testDbUrl, confirmToken } = createIntegrationSql();
  const createdUserIds = [];
  const runId = crypto.randomUUID().slice(0, 8);

  const goTrue = await startMockGoTrueServer({
    sql,
    databaseUrl: testDbUrl,
    confirmationToken: confirmToken,
    port: mockGoTruePort,
  });

  // Verify the running Next.js server is configured to talk to our isolated GoTrue stub.
  const health = await apiRequest(apiBaseUrl, "/api/health");
  assert.equal(health.status, 200, "API server /api/health must return 200");

  try {
    const emailA = `phase-a-user-a-${runId}@local.test`;
    const emailB = `phase-a-user-b-${runId}@local.test`;
    const password = "StrongPassword!123";

    let userA;
    let userB;

    await t.test("1. Registration creates auth.users and public.profiles", async () => {
      userA = await registerTestUser(apiBaseUrl, {
        email: emailA,
        password,
        fullName: "Phase A Founder A",
        phone: "+251911000001",
      });
      createdUserIds.push(userA.user.id);

      const [dbProfile] = await sql`
        SELECT id, full_name, phone
        FROM public.profiles
        WHERE id = ${userA.user.id}
      `;
      assert.ok(dbProfile, "Profile row must exist in PostgreSQL");
      assert.equal(dbProfile.full_name, "Phase A Founder A");
      assert.equal(dbProfile.phone, "+251911000001");
    });

    await t.test("2. Duplicate registration and invalid payloads are rejected", async () => {
      const dup = await apiRequest(apiBaseUrl, "/api/auth/register", {
        method: "POST",
        body: { email: emailA, password, fullName: "Duplicate" },
      });
      assert.equal(dup.status, 409);
      assert.equal(dup.json?.error?.code, "USER_ALREADY_EXISTS");

      const badJson = await apiRequest(apiBaseUrl, "/api/auth/register", {
        method: "POST",
        body: "{not-json",
      });
      assert.equal(badJson.status, 400);
      assert.equal(badJson.json?.error?.code, "INVALID_JSON");

      const shortPass = await apiRequest(apiBaseUrl, "/api/auth/register", {
        method: "POST",
        body: {
          email: `short-${runId}@local.test`,
          password: "123",
          fullName: "Short",
        },
      });
      assert.equal(shortPass.status, 400);
      assert.equal(shortPass.json?.error?.code, "VALIDATION_ERROR");
    });

    await t.test("3. Login succeeds with valid credentials and rejects invalid credentials", async () => {
      const badLogin = await apiRequest(apiBaseUrl, "/api/auth/login", {
        method: "POST",
        body: { email: emailA, password: "WrongPassword!" },
      });
      assert.ok(
        badLogin.status === 400 || badLogin.status === 401,
        `Expected 400 or 401 on invalid login, got ${badLogin.status}`,
      );

      const okLogin = await apiRequest(apiBaseUrl, "/api/auth/login", {
        method: "POST",
        body: { email: emailA, password },
      });
      assert.equal(okLogin.status, 200);
      assert.equal(okLogin.json?.ok, true);
      assert.equal(okLogin.json?.data?.user?.id, userA.user.id);
      assert.equal(okLogin.json?.data?.profile?.fullName, "Phase A Founder A");
      assert.deepEqual(okLogin.json?.data?.memberships, []);
      assert.ok(okLogin.json?.data?.session?.accessToken);
      assert.ok(okLogin.json?.data?.session?.refreshToken);

      userA.accessToken = okLogin.json.data.session.accessToken;
      userA.refreshToken = okLogin.json.data.session.refreshToken;
    });

    await t.test("4. /api/auth/me validates Bearer token and rejects missing/malformed/expired tokens", async () => {
      const meOk = await apiRequest(apiBaseUrl, "/api/auth/me", {
        token: userA.accessToken,
      });
      assert.equal(meOk.status, 200);
      assert.equal(meOk.json?.data?.user?.id, userA.user.id);
      assert.equal(meOk.json?.data?.user?.email, emailA);

      const missing = await apiRequest(apiBaseUrl, "/api/auth/me");
      assert.equal(missing.status, 401);
      assert.equal(missing.json?.error?.code, "MISSING_AUTH_HEADER");

      const malformed = await apiRequest(apiBaseUrl, "/api/auth/me", {
        headers: { Authorization: "Basic dXNlcjpwYXNz" },
      });
      assert.equal(malformed.status, 401);
      assert.equal(malformed.json?.error?.code, "INVALID_AUTH_HEADER");

      const bogus = await apiRequest(apiBaseUrl, "/api/auth/me", {
        token: "not.a.valid.jwt",
      });
      assert.equal(bogus.status, 401);
      assert.equal(bogus.json?.error?.code, "INVALID_OR_EXPIRED_TOKEN");

      const expiredToken = goTrue.createExpiredToken(userA.user.id, emailA);
      const expired = await apiRequest(apiBaseUrl, "/api/auth/me", {
        token: expiredToken,
      });
      assert.equal(expired.status, 401);
      assert.equal(expired.json?.error?.code, "INVALID_OR_EXPIRED_TOKEN");
    });

    await t.test("5. Cross-user isolation and missing-profile recovery", async () => {
      userB = await registerTestUser(apiBaseUrl, {
        email: emailB,
        password,
        fullName: "Phase A User B",
      });
      createdUserIds.push(userB.user.id);

      const meB = await apiRequest(apiBaseUrl, "/api/auth/me", {
        token: userB.accessToken,
      });
      assert.equal(meB.status, 200);
      assert.equal(meB.json?.data?.user?.id, userB.user.id);
      assert.notEqual(meB.json?.data?.user?.id, userA.user.id);

      // Delete User B's profile row directly and verify /api/auth/me syncs it back.
      await sql`DELETE FROM public.profiles WHERE id = ${userB.user.id}`;
      const meRecovered = await apiRequest(apiBaseUrl, "/api/auth/me", {
        token: userB.accessToken,
      });
      assert.equal(meRecovered.status, 200);
      assert.equal(meRecovered.json?.data?.profile?.id, userB.user.id);
      assert.equal(meRecovered.json?.data?.profile?.fullName, "Phase A User B");
    });

    await t.test("6. Refresh token rotation and reuse detection", async () => {
      const oldAccess = userA.accessToken;
      const oldRefresh = userA.refreshToken;

      const invalidRefresh = await apiRequest(apiBaseUrl, "/api/auth/refresh", {
        method: "POST",
        body: { refreshToken: "rt_nonexistent_token" },
      });
      assert.ok(invalidRefresh.status === 400 || invalidRefresh.status === 401);

      const refreshed = await apiRequest(apiBaseUrl, "/api/auth/refresh", {
        method: "POST",
        body: { refreshToken: oldRefresh },
      });
      assert.equal(refreshed.status, 200);
      const newAccess = refreshed.json?.data?.session?.accessToken;
      const newRefresh = refreshed.json?.data?.session?.refreshToken;
      assert.ok(newAccess && newRefresh);
      assert.notEqual(newRefresh, oldRefresh);

      // New access token works
      const meAfterRefresh = await apiRequest(apiBaseUrl, "/api/auth/me", {
        token: newAccess,
      });
      assert.equal(meAfterRefresh.status, 200);

      // Old access token from before refresh is revoked
      const oldAccessRes = await apiRequest(apiBaseUrl, "/api/auth/me", {
        token: oldAccess,
      });
      assert.equal(oldAccessRes.status, 401);

      // Reusing rotated refresh token fails AND revokes the session family
      const reuseRes = await apiRequest(apiBaseUrl, "/api/auth/refresh", {
        method: "POST",
        body: { refreshToken: oldRefresh },
      });
      assert.equal(reuseRes.status, 401);

      const afterReuseRefresh = await apiRequest(apiBaseUrl, "/api/auth/refresh", {
        method: "POST",
        body: { refreshToken: newRefresh },
      });
      assert.equal(afterReuseRefresh.status, 401);
    });

    await t.test("7. Logout revokes access and refresh tokens", async () => {
      const logoutRes = await apiRequest(apiBaseUrl, "/api/auth/logout", {
        method: "POST",
        token: userB.accessToken,
      });
      assert.equal(logoutRes.status, 200);
      assert.equal(logoutRes.json?.data?.signedOut, true);

      const meAfterLogout = await apiRequest(apiBaseUrl, "/api/auth/me", {
        token: userB.accessToken,
      });
      assert.equal(meAfterLogout.status, 401);

      const refreshAfterLogout = await apiRequest(apiBaseUrl, "/api/auth/refresh", {
        method: "POST",
        body: { refreshToken: userB.refreshToken },
      });
      assert.equal(refreshAfterLogout.status, 401);
    });
  } finally {
    await cleanupAuthUsersByIds(sql, createdUserIds).catch(() => {});
    await goTrue.close();
    await sql.end();
  }
});
