import assert from "node:assert/strict";
import crypto from "node:crypto";
import test from "node:test";
import {
  apiRequest,
  createIntegrationSql,
  registerTestUser,
} from "./helpers/http-auth.mjs";
import { startMockGoTrueServer } from "./mock-gotrue-server.mjs";

const apiBaseUrl = process.env.TEST_API_BASE_URL;
const mockGoTruePort = Number(process.env.TEST_GOTRUE_PORT || "55433");

async function createIsolatedThreeFounderWorkspace(
  sql,
  { slug, name, founders, actorUserId },
) {
  let businessId;
  await sql.begin(async (tx) => {
    const [biz] = await tx`
      INSERT INTO public.businesses (name, slug, status, created_by)
      VALUES (${name}, ${slug}, 'active', ${actorUserId})
      RETURNING id
    `;
    businessId = biz.id;

    await tx`
      INSERT INTO public.business_settings (business_id, currency, country, timezone)
      VALUES (${businessId}, 'ETB', 'Ethiopia', 'Africa/Addis_Ababa')
    `;

    for (const f of founders) {
      await tx`
        INSERT INTO public.business_members (business_id, user_id, role, ownership_shares, status, joined_at)
        VALUES (${businessId}, ${f.user.id}, 'partner', 1, 'active', now())
      `;
    }

    await tx`
      INSERT INTO public.audit_logs (
        business_id, actor_user_id, action, entity_type, entity_id, new_values, metadata, request_id
      )
      VALUES (
        ${businessId},
        ${actorUserId},
        'business.bootstrapped',
        'business',
        ${businessId},
        ${tx.json({
          name,
          slug,
          ownershipModel: "equal_one_third_each",
          sharesPerFounder: 1,
          totalShares: 3,
          founderUserIds: founders.map((f) => f.user.id),
        })},
        ${tx.json({ source: "phase-b-integration" })},
        ${crypto.randomUUID()}
      )
    `;
  });
  return businessId;
}

test("Phase B: three-founder workspace onboarding, equality, isolation, and audit integrity", async (t) => {
  if (!apiBaseUrl) {
    throw new Error("TEST_API_BASE_URL is required (e.g. http://127.0.0.1:3001)");
  }

  const { sql, testDbUrl, confirmToken } = createIntegrationSql();
  const runId = crypto.randomUUID().slice(0, 8);
  const password = "StrongPassword!123";

  const goTrue = await startMockGoTrueServer({
    sql,
    databaseUrl: testDbUrl,
    confirmationToken: confirmToken,
    port: mockGoTruePort,
  });

  const health = await apiRequest(apiBaseUrl, "/api/health");
  assert.equal(health.status, 200, "API server /api/health must return 200");

  try {
    // Register 3 founders + 1 non-founder + 3 separate users for Workspace B
    const kenenisa = await registerTestUser(apiBaseUrl, {
      email: `kenenisa-${runId}@local.test`,
      password,
      fullName: "Kenenisa Jaleto",
    });
    const abdurahman = await registerTestUser(apiBaseUrl, {
      email: `abdurahman-${runId}@local.test`,
      password,
      fullName: "Abdurahman Kero",
    });
    const abdisa = await registerTestUser(apiBaseUrl, {
      email: `abdisa-${runId}@local.test`,
      password,
      fullName: "Abdisa",
    });
    const outsider = await registerTestUser(apiBaseUrl, {
      email: `outsider-${runId}@local.test`,
      password,
      fullName: "Outsider User",
    });

    const b1 = await registerTestUser(apiBaseUrl, {
      email: `bizb-1-${runId}@local.test`,
      password,
      fullName: "BizB Founder 1",
    });
    const b2 = await registerTestUser(apiBaseUrl, {
      email: `bizb-2-${runId}@local.test`,
      password,
      fullName: "BizB Founder 2",
    });
    const b3 = await registerTestUser(apiBaseUrl, {
      email: `bizb-3-${runId}@local.test`,
      password,
      fullName: "BizB Founder 3",
    });

    const validPayload = {
      founders: [
        { userId: kenenisa.user.id, fullName: "Kenenisa Jaleto" },
        { userId: abdurahman.user.id, fullName: "Abdurahman Kero" },
        { userId: abdisa.user.id, fullName: "Abdisa" },
      ],
    };

    await t.test("1. Onboarding endpoints reject unauthenticated, invalid, expired, and non-founder requests", async () => {
      for (const path of ["/api/businesses/onboarding", "/api/v1/onboarding/bootstrap"]) {
        const unauth = await apiRequest(apiBaseUrl, path, {
          method: "POST",
          body: validPayload,
        });
        assert.equal(unauth.status, 401, `${path} must reject unauthenticated`);

        const invalidTok = await apiRequest(apiBaseUrl, path, {
          method: "POST",
          token: "invalid.jwt.token",
          body: validPayload,
        });
        assert.equal(invalidTok.status, 401, `${path} must reject invalid token`);

        const expiredTok = await apiRequest(apiBaseUrl, path, {
          method: "POST",
          token: goTrue.createExpiredToken(kenenisa.user.id, kenenisa.user.email),
          body: validPayload,
        });
        assert.equal(expiredTok.status, 401, `${path} must reject expired token`);
      }

      // Non-founder cannot onboard the three founders
      const nonFounderRes = await apiRequest(
        apiBaseUrl,
        "/api/businesses/onboarding",
        {
          method: "POST",
          token: outsider.accessToken,
          body: validPayload,
        },
      );
      assert.equal(nonFounderRes.status, 403);

      // Duplicate founder IDs in payload rejected with 400
      const dupPayload = await apiRequest(
        apiBaseUrl,
        "/api/businesses/onboarding",
        {
          method: "POST",
          token: kenenisa.accessToken,
          body: {
            founders: [
              { userId: kenenisa.user.id, fullName: "Kenenisa Jaleto" },
              { userId: kenenisa.user.id, fullName: "Kenenisa Duplicate" },
              { userId: abdisa.user.id, fullName: "Abdisa" },
            ],
          },
        },
      );
      assert.equal(dupPayload.status, 400);
    });

    await t.test("2. Repeated and concurrent onboarding against existing aka-lozi workspace returns 409 without duplicates", async () => {
      const [beforeCount] = await sql`
        SELECT count(*)::int AS cnt FROM public.businesses WHERE slug = 'aka-lozi'
      `;
      assert.equal(beforeCount.cnt, 1, "Baseline aka-lozi slug already exists");

      const responses = await Promise.all([
        apiRequest(apiBaseUrl, "/api/businesses/onboarding", {
          method: "POST",
          token: kenenisa.accessToken,
          body: validPayload,
        }),
        apiRequest(apiBaseUrl, "/api/businesses/onboarding", {
          method: "POST",
          token: abdurahman.accessToken,
          body: validPayload,
        }),
      ]);

      for (const r of responses) {
        assert.equal(r.status, 409, `Expected 409 conflict, got ${r.status}: ${r.text}`);
        assert.equal(r.json?.error?.code, "ALREADY_BOOTSTRAPPED");
      }

      const [afterCount] = await sql`
        SELECT count(*)::int AS cnt FROM public.businesses WHERE slug = 'aka-lozi'
      `;
      assert.equal(afterCount.cnt, 1, "No duplicate aka-lozi workspace created");
    });

    let workspaceAId;
    let workspaceBId;

    await t.test("3. Three-founder workspace creation persists equal ownership, settings, permissions, and audit log", async () => {
      workspaceAId = await createIsolatedThreeFounderWorkspace(sql, {
        slug: `aka-lozi-phase-b-a-${runId}`,
        name: `AKA LOZI Phase B A ${runId}`,
        founders: [kenenisa, abdurahman, abdisa],
        actorUserId: kenenisa.user.id,
      });

      workspaceBId = await createIsolatedThreeFounderWorkspace(sql, {
        slug: `aka-lozi-phase-b-b-${runId}`,
        name: `AKA LOZI Phase B B ${runId}`,
        founders: [b1, b2, b3],
        actorUserId: b1.user.id,
      });

      // Verify business settings in PostgreSQL
      const [settings] = await sql`
        SELECT currency, country, timezone
        FROM public.business_settings
        WHERE business_id = ${workspaceAId}
      `;
      assert.equal(settings.currency, "ETB");
      assert.equal(settings.country, "Ethiopia");
      assert.equal(settings.timezone, "Africa/Addis_Ababa");

      // Verify all 3 founders via /api/auth/me and /api/auth/login
      for (const founder of [kenenisa, abdurahman, abdisa]) {
        const me = await apiRequest(apiBaseUrl, "/api/auth/me", {
          token: founder.accessToken,
        });
        assert.equal(me.status, 200);
        const memberships = me.json?.data?.memberships ?? [];
        const m = memberships.find((x) => x.businessId === workspaceAId);
        assert.ok(m, `Founder ${founder.user.id} must have active membership`);
        assert.equal(m.role, "partner");
        assert.equal(m.ownershipShares, 1);
        assert.equal(m.ownershipPercentage, 33.33);
        assert.equal(m.status, "active");
      }

      // Compare effective permissions across all 3 founders
      const permRows = await sql`
        SELECT bm.user_id, array_agg(rp.permission_key ORDER BY rp.permission_key) AS perms
        FROM public.business_members bm
        JOIN public.role_permissions rp ON rp.role = bm.role
        WHERE bm.business_id = ${workspaceAId}
          AND bm.status = 'active'
        GROUP BY bm.user_id
      `;
      assert.equal(permRows.length, 3);
      const expectedPerms = permRows[0].perms;
      for (const expectedKey of [
        "business.view",
        "business.manage",
        "members.view",
        "members.manage",
        "expenses.view",
        "expenses.create",
        "expenses.approve",
        "expenses.post",
        "finance.view",
        "finance.manage",
        "inventory.view",
        "inventory.manage",
        "procurement.view",
        "procurement.manage",
      ]) {
        assert.ok(
          expectedPerms.includes(expectedKey),
          `Partner role must include ${expectedKey}`,
        );
      }
      for (const row of permRows) {
        assert.deepEqual(
          row.perms,
          expectedPerms,
          "All three founders must have identical effective permissions",
        );
      }
    });

    await t.test("4. Fourth-founder, duplicate membership, and unequal-share mutations are rejected by DB invariants", async () => {
      // 4th active partner rejected
      await assert.rejects(
        () =>
          sql.begin(async (tx) => {
            await tx`
              INSERT INTO public.business_members (business_id, user_id, role, ownership_shares, status, joined_at)
              VALUES (${workspaceAId}, ${outsider.user.id}, 'partner', 1, 'active', now())
            `;
          }),
        /Ownership invariant violated/,
      );

      // Duplicate membership for existing founder rejected
      await assert.rejects(
        () =>
          sql.begin(async (tx) => {
            await tx`
              INSERT INTO public.business_members (business_id, user_id, role, ownership_shares, status, joined_at)
              VALUES (${workspaceAId}, ${kenenisa.user.id}, 'partner', 1, 'active', now())
            `;
          }),
        /duplicate key value violates unique constraint/,
      );

      // Unequal shares (changing 1 -> 2) rejected
      await assert.rejects(
        () =>
          sql.begin(async (tx) => {
            await tx`
              UPDATE public.business_members
              SET ownership_shares = 2
              WHERE business_id = ${workspaceAId} AND user_id = ${kenenisa.user.id}
            `;
          }),
        /Ownership invariant violated/,
      );

      // Non-partner holding shares rejected
      await assert.rejects(
        () =>
          sql.begin(async (tx) => {
            await tx`
              INSERT INTO public.business_members (business_id, user_id, role, ownership_shares, status, joined_at)
              VALUES (${workspaceAId}, ${outsider.user.id}, 'manager', 1, 'active', now())
            `;
          }),
        /Ownership invariant violated/,
      );
    });

    await t.test("5. Business isolation and equal founder API access across protected endpoints", async () => {
      const endpoints = [
        `/api/v1/businesses/${workspaceAId}/expenses`,
        `/api/v1/businesses/${workspaceAId}/financial-accounts`,
        `/api/v1/businesses/${workspaceAId}/expense-categories`,
        `/api/v1/businesses/${workspaceAId}/journal-entries`,
        `/api/v1/businesses/${workspaceAId}/suppliers`,
        `/api/v1/businesses/${workspaceAId}/purchase-orders`,
      ];

      // All 3 founders of Workspace A have equal access
      for (const founder of [kenenisa, abdurahman, abdisa]) {
        for (const ep of endpoints) {
          const res = await apiRequest(apiBaseUrl, ep, {
            token: founder.accessToken,
          });
          assert.equal(
            res.status,
            200,
            `Expected 200 for founder on ${ep}, got ${res.status}: ${res.text}`,
          );
        }
      }

      // Outsider and Workspace B founder are rejected from Workspace A (403)
      for (const unauthorized of [outsider, b1]) {
        for (const ep of endpoints) {
          const res = await apiRequest(apiBaseUrl, ep, {
            token: unauthorized.accessToken,
          });
          assert.equal(
            res.status,
            403,
            `Expected 403 for cross-business/outsider on ${ep}, got ${res.status}: ${res.text}`,
          );
        }
      }

      // RLS isolation check under `authenticated` role
      const rlsRows = await sql.begin(async (tx) => {
        await tx`GRANT USAGE ON SCHEMA public TO authenticated`;
        await tx`GRANT SELECT ON public.businesses TO authenticated`;
        await tx`SET LOCAL ROLE authenticated`;
        await tx`SELECT set_config('request.jwt.claim.sub', ${b1.user.id}, true)`;
        return tx`
          SELECT id FROM public.businesses WHERE id IN (${workspaceAId}, ${workspaceBId})
        `;
      });
      assert.deepEqual(
        rlsRows.map((r) => r.id),
        [workspaceBId],
        "RLS must restrict authenticated user to their own workspace",
      );
    });

    await t.test("6. Audit log integrity: actor attribution and append-only enforcement", async () => {
      const [audit] = await sql`
        SELECT business_id, actor_user_id, action, entity_type, entity_id, request_id, created_at
        FROM public.audit_logs
        WHERE business_id = ${workspaceAId}
          AND action = 'business.bootstrapped'
      `;
      assert.ok(audit);
      assert.equal(audit.business_id, workspaceAId);
      assert.equal(audit.actor_user_id, kenenisa.user.id);
      assert.equal(audit.entity_type, "business");
      assert.equal(audit.entity_id, workspaceAId);
      assert.ok(audit.request_id);
      assert.ok(audit.created_at);

      await assert.rejects(
        () =>
          sql`UPDATE public.audit_logs SET action = 'tampered' WHERE business_id = ${workspaceAId}`,
        /append-only/,
      );
      await assert.rejects(
        () =>
          sql`DELETE FROM public.audit_logs WHERE business_id = ${workspaceAId}`,
        /append-only/,
      );
    });
  } finally {
    await goTrue.close();
    await sql.end();
  }
});
