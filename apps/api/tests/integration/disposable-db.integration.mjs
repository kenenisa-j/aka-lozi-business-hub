import assert from "node:assert/strict";
import path from "node:path";
import test from "node:test";
import { drizzle } from "drizzle-orm/postgres-js";
import { migrate } from "drizzle-orm/postgres-js/migrator";
import postgres from "postgres";
import {
  assertDisposableIntegrationTarget,
  assertTargetDatabaseIsEmpty,
} from "./db-safety.mjs";

const testDbUrl = process.env.TEST_DATABASE_URL;
const confirmToken = process.env.AKA_LOZI_INTEGRATION_CONFIRM;
const apiBaseUrl = process.env.TEST_API_BASE_URL;

test("1. safety guard rejects non-disposable targets and missing confirmation", () => {
  assert.throws(() =>
    assertDisposableIntegrationTarget(
      "postgresql://postgres:pass@127.0.0.1:5432/aka_lozi_test",
      "DISPOSABLE_DOCKER_55432",
    ),
  );
  assert.throws(() =>
    assertDisposableIntegrationTarget(
      "postgresql://postgres:pass@db.example.com:55432/aka_lozi_integration",
      "DISPOSABLE_DOCKER_55432",
    ),
  );
  assert.throws(() =>
    assertDisposableIntegrationTarget(
      "postgresql://aka_lozi_test_runner:aka_lozi_ephemeral_pass@127.0.0.1:55432/aka_lozi_integration",
      "WRONG",
    ),
  );
});

test("2. disposable Docker PostgreSQL runs standard Drizzle migrations 0000-0017 and enforces invariants", async () => {
  assertDisposableIntegrationTarget(testDbUrl, confirmToken);

  const sql = postgres(testDbUrl, { max: 2 });
  const db = drizzle(sql);

  try {
    await assertTargetDatabaseIsEmpty(sql);

    const migrationsFolder = path.resolve(import.meta.dirname, "../../drizzle");
    await migrate(db, { migrationsFolder });

    const applied = await sql`
      SELECT id FROM drizzle.__drizzle_migrations ORDER BY id
    `;
    assert.equal(applied.length, 18, "Expected 18 Drizzle migrations (0000-0017)");

    const rlsTables = await sql`
      SELECT tablename, rowsecurity
      FROM pg_tables
      WHERE schemaname = 'public'
      ORDER BY tablename
    `;
    assert.ok(rlsTables.length >= 25);
    for (const row of rlsTables) {
      assert.equal(row.rowsecurity, true, `RLS must be enabled on ${row.tablename}`);
    }

    // Seed 3 Auth users in the disposable container and test bootstrap + triggers.
    const f1 = "11111111-1111-4111-8111-111111111111";
    const f2 = "22222222-2222-4222-8222-222222222222";
    const f3 = "33333333-3333-4333-8333-333333333333";
    const f4 = "44444444-4444-4444-8444-444444444444";

    await sql`
      INSERT INTO auth.users (id, email)
      VALUES (${f1}, 'f1@local.test'), (${f2}, 'f2@local.test'), (${f3}, 'f3@local.test'), (${f4}, 'f4@local.test')
    `;

    // Valid 3-founder workspace creation inside one transaction
    let businessId;
    await sql.begin(async (tx) => {
      await tx`
        INSERT INTO public.profiles (id, full_name)
        VALUES (${f1}, 'Kenenisa Jaleto'), (${f2}, 'Abdurahman Kero'), (${f3}, 'Abdisa')
      `;
      const [biz] = await tx`
        INSERT INTO public.businesses (name, slug, status, created_by)
        VALUES ('AKA LOZI', 'aka-lozi', 'active', ${f1})
        RETURNING id
      `;
      businessId = biz.id;
      await tx`INSERT INTO public.business_settings (business_id) VALUES (${businessId})`;
      await tx`
        INSERT INTO public.business_members (business_id, user_id, role, ownership_shares, status, joined_at)
        VALUES
          (${businessId}, ${f1}, 'partner', 1, 'active', now()),
          (${businessId}, ${f2}, 'partner', 1, 'active', now()),
          (${businessId}, ${f3}, 'partner', 1, 'active', now())
      `;
      await tx`
        INSERT INTO public.audit_logs (business_id, actor_user_id, action, entity_type, entity_id)
        VALUES (${businessId}, NULL, 'business.bootstrapped', 'business', ${businessId})
      `;
    });

    // Audit log append-only enforcement
    await assert.rejects(
      () =>
        sql`UPDATE public.audit_logs SET action = 'tampered' WHERE business_id = ${businessId}`,
      /append-only/,
    );
    await assert.rejects(
      () =>
        sql`DELETE FROM public.audit_logs WHERE business_id = ${businessId}`,
      /append-only/,
    );

    // Physical business deletion blocked
    await assert.rejects(
      () => sql`DELETE FROM public.businesses WHERE id = ${businessId}`,
      /Physical deletion of businesses is forbidden/,
    );

    // 4th active partner rejected at commit by deferred ownership invariant
    await assert.rejects(
      () =>
        sql.begin(async (tx) => {
          await tx`
            INSERT INTO public.business_members (business_id, user_id, role, ownership_shares, status, joined_at)
            VALUES (${businessId}, ${f4}, 'partner', 1, 'active', now())
          `;
        }),
      /Ownership invariant violated/,
    );
  } finally {
    await sql.end();
  }
});

test("3. HTTP API rejects unauthenticated access across protected endpoints", async () => {
  if (!apiBaseUrl) {
    throw new Error("TEST_API_BASE_URL is required (e.g. http://127.0.0.1:3000)");
  }

  const healthRes = await fetch(`${apiBaseUrl}/api/health`);
  assert.equal(healthRes.status, 200);

  const dummyBiz = "11111111-1111-4111-8111-111111111111";
  for (const [method, endpoint] of [
    ["GET", "/api/auth/me"],
    ["POST", "/api/v1/onboarding/bootstrap"],
    ["GET", `/api/v1/businesses/${dummyBiz}/expenses`],
    ["GET", `/api/v1/businesses/${dummyBiz}/financial-accounts`],
    ["GET", `/api/v1/businesses/${dummyBiz}/journal-entries`],
    ["GET", `/api/v1/businesses/${dummyBiz}/suppliers`],
    ["GET", `/api/v1/businesses/${dummyBiz}/purchase-orders`],
  ]) {
    const res = await fetch(`${apiBaseUrl}${endpoint}`, { method });
    assert.equal(
      res.status,
      401,
      `Expected 401 for unauthenticated ${method} ${endpoint}, got ${res.status}`,
    );
  }
});
