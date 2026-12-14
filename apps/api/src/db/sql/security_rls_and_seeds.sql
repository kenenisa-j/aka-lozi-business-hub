-- ============================================================================
-- AKA LOZI — Security, Supabase Auth FKs, Triggers, RLS & Role Permission Seeds
-- ============================================================================

-- 1. SUPABASE AUTH FOREIGN KEYS
ALTER TABLE "public"."profiles"
  ADD CONSTRAINT "profiles_id_auth_users_fk"
  FOREIGN KEY ("id") REFERENCES "auth"."users"("id") ON DELETE CASCADE;

ALTER TABLE "public"."businesses"
  ADD CONSTRAINT "businesses_created_by_auth_users_fk"
  FOREIGN KEY ("created_by") REFERENCES "auth"."users"("id") ON DELETE RESTRICT;

ALTER TABLE "public"."business_members"
  ADD CONSTRAINT "business_members_user_id_auth_users_fk"
  FOREIGN KEY ("user_id") REFERENCES "auth"."users"("id") ON DELETE CASCADE;

ALTER TABLE "public"."business_members"
  ADD CONSTRAINT "business_members_invited_by_auth_users_fk"
  FOREIGN KEY ("invited_by") REFERENCES "auth"."users"("id") ON DELETE SET NULL;

-- Preserve actor attribution: do not allow deleting an Auth user who has audit history.
ALTER TABLE "public"."audit_logs"
  ADD CONSTRAINT "audit_logs_actor_user_id_auth_users_fk"
  FOREIGN KEY ("actor_user_id") REFERENCES "auth"."users"("id") ON DELETE RESTRICT;

-- 2. AUTOMATIC updated_at TRIGGER
CREATE OR REPLACE FUNCTION "public"."set_updated_at"()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = pg_catalog, public
AS $$
BEGIN
  NEW.updated_at = pg_catalog.now();
  RETURN NEW;
END;
$$;

CREATE TRIGGER "profiles_set_updated_at"
  BEFORE UPDATE ON "public"."profiles"
  FOR EACH ROW EXECUTE FUNCTION "public"."set_updated_at"();

CREATE TRIGGER "businesses_set_updated_at"
  BEFORE UPDATE ON "public"."businesses"
  FOR EACH ROW EXECUTE FUNCTION "public"."set_updated_at"();

CREATE TRIGGER "business_settings_set_updated_at"
  BEFORE UPDATE ON "public"."business_settings"
  FOR EACH ROW EXECUTE FUNCTION "public"."set_updated_at"();

CREATE TRIGGER "business_members_set_updated_at"
  BEFORE UPDATE ON "public"."business_members"
  FOR EACH ROW EXECUTE FUNCTION "public"."set_updated_at"();

-- 3. PREVENT PHYSICAL DELETION OF BUSINESSES
CREATE OR REPLACE FUNCTION "public"."prevent_business_delete"()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = pg_catalog, public
AS $$
BEGIN
  RAISE EXCEPTION 'Physical deletion of businesses is forbidden; set status = archived instead';
END;
$$;

CREATE TRIGGER "businesses_prevent_delete"
  BEFORE DELETE ON "public"."businesses"
  FOR EACH ROW EXECUTE FUNCTION "public"."prevent_business_delete"();

-- 4. APPEND-ONLY ENFORCEMENT FOR audit_logs
CREATE OR REPLACE FUNCTION "public"."prevent_audit_log_mutation"()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = pg_catalog, public
AS $$
BEGIN
  RAISE EXCEPTION 'audit_logs is append-only: % operations are forbidden', TG_OP;
END;
$$;

CREATE TRIGGER "audit_logs_append_only"
  BEFORE UPDATE OR DELETE ON "public"."audit_logs"
  FOR EACH ROW EXECUTE FUNCTION "public"."prevent_audit_log_mutation"();

-- 5. TRANSACTIONAL OWNERSHIP INTEGRITY (DEFERRABLE CONSTRAINT TRIGGERS)
-- Every business (active or archived) must have at transaction commit:
--   - Exactly 3 active members with role = 'partner'
--   - Exactly 1 ownership_share per active partner (total = 3 shares)
--   - Zero ownership_shares for active non-partner members
CREATE OR REPLACE FUNCTION "public"."check_business_ownership_invariant"("target_business_id" uuid)
RETURNS void
LANGUAGE plpgsql
SET search_path = pg_catalog, public
AS $$
DECLARE
  biz_exists boolean;
  active_partner_count integer;
  active_partner_one_share_count integer;
  total_active_shares integer;
  active_non_partner_shareholders integer;
BEGIN
  SELECT EXISTS (
    SELECT 1 FROM "public"."businesses" b WHERE b."id" = "target_business_id"
  ) INTO biz_exists;

  IF NOT biz_exists THEN
    RETURN;
  END IF;

  SELECT
    COUNT(*) FILTER (WHERE bm."status" = 'active' AND bm."role" = 'partner'),
    COUNT(*) FILTER (WHERE bm."status" = 'active' AND bm."role" = 'partner' AND bm."ownership_shares" = 1),
    COALESCE(SUM(bm."ownership_shares") FILTER (WHERE bm."status" = 'active'), 0),
    COUNT(*) FILTER (WHERE bm."status" = 'active' AND bm."role" <> 'partner' AND bm."ownership_shares" <> 0)
  INTO
    active_partner_count,
    active_partner_one_share_count,
    total_active_shares,
    active_non_partner_shareholders
  FROM "public"."business_members" bm
  WHERE bm."business_id" = "target_business_id";

  IF active_non_partner_shareholders > 0 THEN
    RAISE EXCEPTION 'Ownership invariant violated for business %: active non-partner members must have 0 shares',
      "target_business_id";
  END IF;

  IF active_partner_count <> 3
     OR active_partner_one_share_count <> 3
     OR total_active_shares <> 3 THEN
    RAISE EXCEPTION 'Ownership invariant violated for business %: must have 3 active partners with 1 share each (partners=%, one_share=%, total=%)',
      "target_business_id", active_partner_count, active_partner_one_share_count, total_active_shares;
  END IF;
END;
$$;

CREATE OR REPLACE FUNCTION "public"."enforce_ownership_on_business"()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = pg_catalog, public
AS $$
BEGIN
  IF TG_OP IN ('INSERT', 'UPDATE') THEN
    PERFORM "public"."check_business_ownership_invariant"(NEW."id");
  END IF;

  RETURN NULL;
END;
$$;

CREATE OR REPLACE FUNCTION "public"."enforce_ownership_on_member"()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = pg_catalog, public
AS $$
BEGIN
  IF TG_OP = 'INSERT' THEN
    PERFORM "public"."check_business_ownership_invariant"(NEW."business_id");
  ELSIF TG_OP = 'DELETE' THEN
    PERFORM "public"."check_business_ownership_invariant"(OLD."business_id");
  ELSIF TG_OP = 'UPDATE' THEN
    PERFORM "public"."check_business_ownership_invariant"(NEW."business_id");
    IF OLD."business_id" IS DISTINCT FROM NEW."business_id" THEN
      PERFORM "public"."check_business_ownership_invariant"(OLD."business_id");
    END IF;
  END IF;

  RETURN NULL;
END;
$$;

CREATE CONSTRAINT TRIGGER "businesses_ownership_invariant"
  AFTER INSERT OR UPDATE OF "status" ON "public"."businesses"
  DEFERRABLE INITIALLY DEFERRED
  FOR EACH ROW EXECUTE FUNCTION "public"."enforce_ownership_on_business"();

CREATE CONSTRAINT TRIGGER "business_members_ownership_invariant"
  AFTER INSERT OR UPDATE OF "business_id", "role", "ownership_shares", "status" OR DELETE ON "public"."business_members"
  DEFERRABLE INITIALLY DEFERRED
  FOR EACH ROW EXECUTE FUNCTION "public"."enforce_ownership_on_member"();

-- 6. RLS SECURITY HELPER FUNCTIONS
-- Fixed safe search_path (pg_catalog, public) + fully schema-qualified references.
CREATE OR REPLACE FUNCTION "public"."is_active_business_member"("target_business_id" uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
  SELECT EXISTS (
    SELECT 1
    FROM "public"."business_members" bm
    WHERE bm."business_id" = "target_business_id"
      AND bm."user_id" = auth.uid()
      AND bm."status" = 'active'
  );
$$;

CREATE OR REPLACE FUNCTION "public"."has_business_role"(
  "target_business_id" uuid,
  "allowed_roles" "public"."member_role"[]
)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
  SELECT EXISTS (
    SELECT 1
    FROM "public"."business_members" bm
    WHERE bm."business_id" = "target_business_id"
      AND bm."user_id" = auth.uid()
      AND bm."status" = 'active'
      AND bm."role" = ANY("allowed_roles")
  );
$$;

CREATE OR REPLACE FUNCTION "public"."shares_business_with"("target_user_id" uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
  SELECT EXISTS (
    SELECT 1
    FROM "public"."business_members" bm_self
    INNER JOIN "public"."business_members" bm_other
      ON bm_self."business_id" = bm_other."business_id"
    WHERE bm_self."user_id" = auth.uid()
      AND bm_self."status" = 'active'
      AND bm_other."user_id" = "target_user_id"
      AND bm_other."status" = 'active'
  );
$$;

REVOKE ALL ON FUNCTION "public"."is_active_business_member"(uuid) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION "public"."has_business_role"(uuid, "public"."member_role"[]) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION "public"."shares_business_with"(uuid) FROM PUBLIC, anon;

GRANT EXECUTE ON FUNCTION "public"."is_active_business_member"(uuid) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION "public"."has_business_role"(uuid, "public"."member_role"[]) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION "public"."shares_business_with"(uuid) TO authenticated, service_role;

-- 7. ENABLE ROW LEVEL SECURITY ON ALL TABLES
ALTER TABLE "public"."profiles" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "public"."businesses" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "public"."business_settings" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "public"."business_members" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "public"."role_permissions" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "public"."audit_logs" ENABLE ROW LEVEL SECURITY;

-- 8. RLS POLICIES

-- profiles: users can read own profile or active co-members; insert/update only own profile.
CREATE POLICY "profiles_select_own_or_comember"
  ON "public"."profiles"
  FOR SELECT
  TO authenticated
  USING (
    auth.uid() = "id"
    OR "public"."shares_business_with"("id")
  );

CREATE POLICY "profiles_insert_own"
  ON "public"."profiles"
  FOR INSERT
  TO authenticated
  WITH CHECK (auth.uid() = "id");

CREATE POLICY "profiles_update_own"
  ON "public"."profiles"
  FOR UPDATE
  TO authenticated
  USING (auth.uid() = "id")
  WITH CHECK (auth.uid() = "id");

-- businesses: active members can read; all mutations are backend-only.
CREATE POLICY "businesses_select_active_member"
  ON "public"."businesses"
  FOR SELECT
  TO authenticated
  USING ("public"."is_active_business_member"("id"));

-- business_settings: active members can read; mutations must go through audited backend APIs.
CREATE POLICY "business_settings_select_active_member"
  ON "public"."business_settings"
  FOR SELECT
  TO authenticated
  USING ("public"."is_active_business_member"("business_id"));

-- business_members: active members can read co-members; NO client insert/update/delete.
-- Prevents self-escalation to partner or tampering with ownership_shares.
CREATE POLICY "business_members_select_active_member"
  ON "public"."business_members"
  FOR SELECT
  TO authenticated
  USING ("public"."is_active_business_member"("business_id"));

-- role_permissions: authenticated users can read; NO client mutations.
CREATE POLICY "role_permissions_select_authenticated"
  ON "public"."role_permissions"
  FOR SELECT
  TO authenticated
  USING (true);

-- audit_logs: only active partners can read; inserts are backend-only; updates/deletes blocked.
CREATE POLICY "audit_logs_select_partner"
  ON "public"."audit_logs"
  FOR SELECT
  TO authenticated
  USING (
    "public"."has_business_role"(
      "business_id",
      ARRAY['partner']::"public"."member_role"[]
    )
  );

-- 9. SEED ROLE PERMISSIONS (IDEMPOTENT)
INSERT INTO "public"."role_permissions" ("role", "permission_key")
VALUES
  -- Partner: all permissions (expense approval still requires all 3 partners individually)
  ('partner', 'business.view'),
  ('partner', 'business.manage'),
  ('partner', 'members.view'),
  ('partner', 'members.manage'),
  ('partner', 'expenses.view'),
  ('partner', 'expenses.create'),
  ('partner', 'expenses.approve'),
  ('partner', 'expenses.post'),
  ('partner', 'finance.view'),
  ('partner', 'finance.manage'),
  ('partner', 'inventory.view'),
  ('partner', 'inventory.manage'),
  ('partner', 'production.view'),
  ('partner', 'production.manage'),
  ('partner', 'sales.view'),
  ('partner', 'sales.manage'),
  ('partner', 'reports.view'),
  ('partner', 'documents.view'),
  ('partner', 'documents.manage'),
  ('partner', 'chat.view'),
  ('partner', 'chat.send'),

  -- Manager: operational management (inventory, production, sales, documents), no partner/finance-posting authority
  ('manager', 'business.view'),
  ('manager', 'members.view'),
  ('manager', 'expenses.view'),
  ('manager', 'expenses.create'),
  ('manager', 'finance.view'),
  ('manager', 'inventory.view'),
  ('manager', 'inventory.manage'),
  ('manager', 'production.view'),
  ('manager', 'production.manage'),
  ('manager', 'sales.view'),
  ('manager', 'sales.manage'),
  ('manager', 'reports.view'),
  ('manager', 'documents.view'),
  ('manager', 'documents.manage'),
  ('manager', 'chat.view'),
  ('manager', 'chat.send'),

  -- Accountant: financial visibility, reporting, and document management; no approvals or operational edits
  ('accountant', 'business.view'),
  ('accountant', 'members.view'),
  ('accountant', 'expenses.view'),
  ('accountant', 'expenses.create'),
  ('accountant', 'finance.view'),
  ('accountant', 'sales.view'),
  ('accountant', 'reports.view'),
  ('accountant', 'documents.view'),
  ('accountant', 'documents.manage'),
  ('accountant', 'chat.view'),
  ('accountant', 'chat.send'),

  -- Staff: basic workspace participation, expense submission, read-only inventory/production/documents, chat
  ('staff', 'business.view'),
  ('staff', 'expenses.create'),
  ('staff', 'inventory.view'),
  ('staff', 'production.view'),
  ('staff', 'documents.view'),
  ('staff', 'chat.view'),
  ('staff', 'chat.send')
ON CONFLICT ("role", "permission_key") DO NOTHING;
