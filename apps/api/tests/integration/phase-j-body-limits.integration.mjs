import assert from "node:assert/strict";
import test from "node:test";
import { apiRequest, createIntegrationSql } from "./helpers/http-auth.mjs";
import { setupStandardTestWorkspaces } from "./helpers/workspace.mjs";
import { startMockGoTrueServer } from "./mock-gotrue-server.mjs";

const apiBaseUrl = process.env.TEST_API_BASE_URL;
const mockGoTruePort = Number(process.env.TEST_GOTRUE_PORT || "55433");

function makeChunkedOversizedStream(payloadString) {
  const bytes = new TextEncoder().encode(payloadString);
  const chunkSize = 64 * 1024;
  let offset = 0;
  return new ReadableStream({
    pull(controller) {
      if (offset >= bytes.byteLength) {
        controller.close();
        return;
      }
      const end = Math.min(offset + chunkSize, bytes.byteLength);
      controller.enqueue(bytes.subarray(offset, end));
      offset = end;
    },
  });
}

test("Phase J: consistent streaming 2 MiB body-size enforcement across auth and v1 routes", async (t) => {
  if (!apiBaseUrl) {
    throw new Error("TEST_API_BASE_URL is required (e.g. http://127.0.0.1:3001)");
  }

  const { sql, testDbUrl, confirmToken } = createIntegrationSql();
  const goTrue = await startMockGoTrueServer({
    sql,
    databaseUrl: testDbUrl,
    confirmationToken: confirmToken,
    port: mockGoTruePort,
  });

  const health = await apiRequest(apiBaseUrl, "/api/health");
  assert.equal(health.status, 200);

  try {
    const ctx = await setupStandardTestWorkspaces(sql, apiBaseUrl, "phase-j-body");
    const {
      runId,
      businessAId,
      categoryA,
      foundersA: { kenenisa },
    } = ctx;

    await t.test("1. Normal registration and login succeed", async () => {
      const email = `phase-j-ok-${runId}@local.test`;
      const password = "StrongPassword!123";

      const reg = await apiRequest(apiBaseUrl, "/api/auth/register", {
        method: "POST",
        body: { email, password, fullName: "Phase J Body Test" },
      });
      assert.equal(reg.status, 201);

      const login = await apiRequest(apiBaseUrl, "/api/auth/login", {
        method: "POST",
        body: { email, password },
      });
      assert.equal(login.status, 200);
      assert.ok(login.json?.data?.session?.accessToken);
    });

    await t.test("2. Oversized login (Content-Length & chunked) returns 413", async () => {
      const oversized = JSON.stringify({
        email: `phase-j-big-${runId}@local.test`,
        password: "x".repeat(2 * 1024 * 1024 + 512),
      });

      const clRes = await fetch(`${apiBaseUrl}/api/auth/login`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: oversized,
      });
      assert.equal(clRes.status, 413);

      const chunkRes = await fetch(`${apiBaseUrl}/api/auth/login`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: makeChunkedOversizedStream(oversized),
        duplex: "half",
      });
      assert.equal(chunkRes.status, 413);
    });

    await t.test(
      "3. Oversized registration (chunked) returns 413 and creates no user/profile",
      async () => {
        const email = `phase-j-reject-${runId}@local.test`;
        const oversized = JSON.stringify({
          email,
          password: "StrongPassword!123",
          fullName: "x".repeat(2 * 1024 * 1024 + 512),
        });

        const regRes = await fetch(`${apiBaseUrl}/api/auth/register`, {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: makeChunkedOversizedStream(oversized),
          duplex: "half",
        });
        assert.equal(regRes.status, 413);

        const users = await sql`
          SELECT id FROM auth.users WHERE email = ${email}
        `;
        assert.equal(users.length, 0);
      },
    );

    await t.test(
      "4. Oversized chunked JSON on /api/v1/businesses/{id}/expenses returns 413 and creates no expense",
      async () => {
        const ref = `PJ-BIG-${runId}`;
        const oversized = JSON.stringify({
          referenceNumber: ref,
          description: "x".repeat(2 * 1024 * 1024 + 512),
          categoryId: categoryA.id,
          amount: "100.00",
          expenseDate: "2026-03-15",
        });

        const expRes = await fetch(
          `${apiBaseUrl}/api/v1/businesses/${businessAId}/expenses`,
          {
            method: "POST",
            headers: {
              "content-type": "application/json",
              authorization: `Bearer ${kenenisa.accessToken}`,
            },
            body: makeChunkedOversizedStream(oversized),
            duplex: "half",
          },
        );
        assert.equal(expRes.status, 413);

        const rows = await sql`
          SELECT id FROM public.expenses
          WHERE business_id = ${businessAId} AND reference_number = ${ref}
        `;
        assert.equal(rows.length, 0);
      },
    );

    await t.test("5. Malformed JSON returns 400 on both auth and v1 routes", async () => {
      const authMalformed = await fetch(`${apiBaseUrl}/api/auth/login`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: "{bad-json",
      });
      assert.equal(authMalformed.status, 400);

      const v1Malformed = await fetch(
        `${apiBaseUrl}/api/v1/businesses/${businessAId}/expenses`,
        {
          method: "POST",
          headers: {
            "content-type": "application/json",
            authorization: `Bearer ${kenenisa.accessToken}`,
          },
          body: "{bad-json",
        },
      );
      assert.equal(v1Malformed.status, 400);
    });
  } finally {
    await goTrue.close();
    await sql.end({ timeout: 5 });
  }
});
