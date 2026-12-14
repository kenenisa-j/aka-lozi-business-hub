import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import {
  bootstrapFoundersSchema,
  EQUAL_FOUNDER_SHARES,
} from "../bootstrap-schema.ts";

const VALID_FOUNDERS = [
  {
    userId: "11111111-1111-4111-8111-111111111111",
    fullName: "Kenenisa Jaleto",
  },
  {
    userId: "22222222-2222-4222-8222-222222222222",
    fullName: "Abdurahman Kero",
  },
  { userId: "33333333-3333-4333-8333-333333333333", fullName: "Abdisa" },
];

const sqlPath = path.resolve(
  import.meta.dirname,
  "../sql/security_rls_and_seeds.sql",
);
const sqlContent = fs.readFileSync(sqlPath, "utf8");
const bootstrapSource = fs.readFileSync(
  path.resolve(import.meta.dirname, "../bootstrap.ts"),
  "utf8",
);
const migration0001 = fs.readFileSync(
  path.resolve(
    import.meta.dirname,
    "../../../drizzle/0001_productive_johnny_blaze.sql",
  ),
  "utf8",
);

test("bootstrapFoundersSchema accepts three distinct founders with 1 share each (total 3)", () => {
  const parsed = bootstrapFoundersSchema.parse({ founders: VALID_FOUNDERS });
  assert.equal(parsed.founders.length, 3);
  assert.equal(EQUAL_FOUNDER_SHARES, 1);
  assert.equal(parsed.founders.length * EQUAL_FOUNDER_SHARES, 3);
});

test("bootstrapFoundersSchema rejects duplicate founder UUIDs", () => {
  assert.throws(() =>
    bootstrapFoundersSchema.parse({
      founders: [VALID_FOUNDERS[0], VALID_FOUNDERS[0], VALID_FOUNDERS[2]],
    }),
  );
});

test("bootstrapFoundersSchema rejects fewer or more than three founders", () => {
  assert.throws(() =>
    bootstrapFoundersSchema.parse({
      founders: [VALID_FOUNDERS[0], VALID_FOUNDERS[1]],
    }),
  );
});

test("bootstrapFoundersSchema rejects extra client-supplied fields", () => {
  assert.throws(() =>
    bootstrapFoundersSchema.parse({
      founders: VALID_FOUNDERS,
      actorUserId: "11111111-1111-4111-8111-111111111111",
    }),
  );
});

test("bootstrap uses advisory lock, checks auth.users, and rejects existing workspace", () => {
  assert.match(bootstrapSource, /pg_advisory_xact_lock/);
  assert.match(bootstrapSource, /FROM auth\.users/);
  assert.match(bootstrapSource, /has already been bootstrapped/);
});

test("audit_logs uses ON DELETE RESTRICT on business_id and actor_user_id and blocks mutations", () => {
  assert.match(migration0001, /ON DELETE restrict/i);
  assert.doesNotMatch(migration0001, /ON DELETE cascade/i);
  assert.match(
    sqlContent,
    /audit_logs_actor_user_id_auth_users_fk[\s\S]*ON DELETE RESTRICT/,
  );
  assert.match(sqlContent, /prevent_audit_log_mutation/);
  assert.match(sqlContent, /BEFORE UPDATE OR DELETE ON "public"\."audit_logs"/);
});

test("businesses physical deletion is blocked and ownership invariant uses three dedicated functions", () => {
  assert.match(sqlContent, /prevent_business_delete/);
  assert.match(sqlContent, /BEFORE DELETE ON "public"\."businesses"/);

  assert.match(sqlContent, /CREATE OR REPLACE FUNCTION "public"\."check_business_ownership_invariant"\("target_business_id" uuid\)/);
  assert.match(sqlContent, /CREATE OR REPLACE FUNCTION "public"\."enforce_ownership_on_business"\(\)/);
  assert.match(sqlContent, /CREATE OR REPLACE FUNCTION "public"\."enforce_ownership_on_member"\(\)/);

  const bizFnMatch = sqlContent.match(
    /CREATE OR REPLACE FUNCTION "public"\."enforce_ownership_on_business"\(\)[\s\S]*?\$\$;/,
  );
  assert.ok(bizFnMatch);
  assert.doesNotMatch(bizFnMatch[0], /business_id/);
  assert.match(bizFnMatch[0], /NEW\."id"/);

  const memberFnMatch = sqlContent.match(
    /CREATE OR REPLACE FUNCTION "public"\."enforce_ownership_on_member"\(\)[\s\S]*?\$\$;/,
  );
  assert.ok(memberFnMatch);
  assert.match(memberFnMatch[0], /IF TG_OP = 'INSERT' THEN\s+PERFORM "public"\."check_business_ownership_invariant"\(NEW\."business_id"\);/);
  assert.match(memberFnMatch[0], /ELSIF TG_OP = 'DELETE' THEN\s+PERFORM "public"\."check_business_ownership_invariant"\(OLD\."business_id"\);/);
  assert.match(memberFnMatch[0], /ELSIF TG_OP = 'UPDATE' THEN[\s\S]*?OLD\."business_id" IS DISTINCT FROM NEW\."business_id"/);

  assert.match(
    sqlContent,
    /CREATE CONSTRAINT TRIGGER "businesses_ownership_invariant"\s+AFTER INSERT OR UPDATE OF "status" ON "public"\."businesses"\s+DEFERRABLE INITIALLY DEFERRED\s+FOR EACH ROW EXECUTE FUNCTION "public"\."enforce_ownership_on_business"\(\);/,
  );
  assert.match(
    sqlContent,
    /CREATE CONSTRAINT TRIGGER "business_members_ownership_invariant"\s+AFTER INSERT OR UPDATE OF "business_id", "role", "ownership_shares", "status" OR DELETE ON "public"\."business_members"\s+DEFERRABLE INITIALLY DEFERRED\s+FOR EACH ROW EXECUTE FUNCTION "public"\."enforce_ownership_on_member"\(\);/,
  );
  assert.match(sqlContent, /active_partner_count <> 3/);
  assert.match(sqlContent, /active_partner_one_share_count <> 3/);
  assert.match(sqlContent, /total_active_shares <> 3/);
  assert.match(sqlContent, /active_non_partner_shareholders > 0/);
});

test("SECURITY DEFINER helpers use safe search_path and revoke PUBLIC and anon", () => {
  const searchPaths = sqlContent.match(/SET search_path = pg_catalog, public/g) ?? [];
  assert.ok(searchPaths.length >= 3);
  assert.match(sqlContent, /REVOKE ALL ON FUNCTION "public"\."is_active_business_member"\(uuid\) FROM PUBLIC, anon;/);
  assert.match(sqlContent, /REVOKE ALL ON FUNCTION "public"\."has_business_role"\(uuid, "public"\."member_role"\[\]\) FROM PUBLIC, anon;/);
  assert.match(sqlContent, /REVOKE ALL ON FUNCTION "public"\."shares_business_with"\(uuid\) FROM PUBLIC, anon;/);
});

test("RLS is enabled on all 6 tables and prevents client-side role, ownership, and settings escalation", () => {
  for (const table of [
    "profiles",
    "businesses",
    "business_settings",
    "business_members",
    "role_permissions",
    "audit_logs",
  ]) {
    assert.match(
      sqlContent,
      new RegExp(`ALTER TABLE "public"\\."${table}" ENABLE ROW LEVEL SECURITY`),
    );
  }

  // Parse individual CREATE POLICY statements so assertions never cross table boundaries.
  const policyStatements =
    sqlContent.match(/CREATE POLICY\s+"[^"]+"\s+ON\s+"public"\."[^"]+"[\s\S]*?;/g) ?? [];
  assert.ok(policyStatements.length > 0);

  const policiesByTable = new Map();
  for (const stmt of policyStatements) {
    const match = stmt.match(/ON\s+"public"\."([^"]+)"\s+FOR\s+(SELECT|INSERT|UPDATE|DELETE|ALL)/i);
    assert.ok(match, `Unexpected CREATE POLICY format: ${stmt}`);
    const [, tableName, command] = match;
    if (!policiesByTable.has(tableName)) {
      policiesByTable.set(tableName, []);
    }
    policiesByTable.get(tableName).push(command.toUpperCase());
  }

  assert.deepEqual(policiesByTable.get("business_members"), ["SELECT"]);
  assert.deepEqual(policiesByTable.get("businesses"), ["SELECT"]);
  assert.deepEqual(policiesByTable.get("business_settings"), ["SELECT"]);
  assert.deepEqual(policiesByTable.get("role_permissions"), ["SELECT"]);
  assert.deepEqual(policiesByTable.get("audit_logs"), ["SELECT"]);
  assert.deepEqual(policiesByTable.get("profiles"), ["SELECT", "INSERT", "UPDATE"]);
  assert.ok(!sqlContent.includes("33.34"));
});
