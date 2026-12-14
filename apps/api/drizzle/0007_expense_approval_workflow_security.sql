-- Phase 2.3: expense approval workflow safeguards and client read policies.

ALTER TABLE "public"."expense_approval_rounds"
  ADD CONSTRAINT "expense_approval_rounds_submitted_by_auth_users_fk"
  FOREIGN KEY ("submitted_by_user_id") REFERENCES "auth"."users"("id") ON DELETE RESTRICT;
--> statement-breakpoint

ALTER TABLE "public"."expense_approvals"
  ADD CONSTRAINT "expense_approvals_founder_auth_users_fk"
  FOREIGN KEY ("founder_user_id") REFERENCES "auth"."users"("id") ON DELETE RESTRICT;
--> statement-breakpoint

ALTER TABLE "public"."expense_approval_rounds"
  ADD CONSTRAINT "expense_approval_rounds_completion_check"
  CHECK (
    ("status" = 'pending' AND "completed_at" IS NULL)
    OR ("status" <> 'pending' AND "completed_at" IS NOT NULL)
  );
--> statement-breakpoint

CREATE OR REPLACE FUNCTION "public"."lock_business_before_member_change"()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = pg_catalog, public
AS $$
BEGIN
  IF TG_OP = 'INSERT' THEN
    PERFORM b."id"
    FROM "public"."businesses" b
    WHERE b."id" = NEW."business_id"
    FOR UPDATE;
  ELSIF TG_OP = 'DELETE' THEN
    PERFORM b."id"
    FROM "public"."businesses" b
    WHERE b."id" = OLD."business_id"
    FOR UPDATE;
  ELSE
    PERFORM b."id"
    FROM "public"."businesses" b
    WHERE b."id" IN (OLD."business_id", NEW."business_id")
    ORDER BY b."id"
    FOR UPDATE;
  END IF;
  IF TG_OP = 'DELETE' THEN
    RETURN OLD;
  END IF;
  RETURN NEW;
END;
$$;
--> statement-breakpoint

CREATE TRIGGER "business_members_approval_lock"
  BEFORE INSERT OR UPDATE OR DELETE ON "public"."business_members"
  FOR EACH ROW EXECUTE FUNCTION "public"."lock_business_before_member_change"();
--> statement-breakpoint

CREATE OR REPLACE FUNCTION "public"."guard_expense_approval_workflow"()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = pg_catalog, public
AS $$
DECLARE
  material_change boolean;
  revision_change boolean;
BEGIN
  IF NEW."id" IS DISTINCT FROM OLD."id"
     OR NEW."business_id" IS DISTINCT FROM OLD."business_id"
     OR NEW."created_by_user_id" IS DISTINCT FROM OLD."created_by_user_id" THEN
    RAISE EXCEPTION 'Expense identity and creator are immutable';
  END IF;

  material_change :=
    NEW."reference_number" IS DISTINCT FROM OLD."reference_number"
    OR NEW."description" IS DISTINCT FROM OLD."description"
    OR NEW."category_id" IS DISTINCT FROM OLD."category_id"
    OR NEW."amount" IS DISTINCT FROM OLD."amount"
    OR NEW."currency" IS DISTINCT FROM OLD."currency"
    OR NEW."expense_date" IS DISTINCT FROM OLD."expense_date";
  revision_change := NEW."revision_number" IS DISTINCT FROM OLD."revision_number";

  IF material_change THEN
    IF revision_change THEN
      RAISE EXCEPTION 'Revision numbers are maintained by the approval workflow';
    END IF;
    IF NEW."status" IS DISTINCT FROM OLD."status" AND NEW."status" <> 'draft' THEN
      RAISE EXCEPTION 'Material expense edits must return the expense to draft';
    END IF;
    NEW."revision_number" := OLD."revision_number" + 1;
    IF OLD."status" IN ('pending_approval', 'rejected', 'approved') THEN
      NEW."status" := 'draft';
    END IF;
  ELSIF revision_change THEN
    IF NEW."revision_number" <> OLD."revision_number" + 1
       OR NEW."status" <> 'draft'
       OR OLD."status" NOT IN ('draft', 'pending_approval', 'rejected', 'approved') THEN
      RAISE EXCEPTION 'Invalid expense revision transition';
    END IF;
  END IF;

  IF NEW."status" IS DISTINCT FROM OLD."status" THEN
    IF NOT (
      (OLD."status" = 'draft' AND NEW."status" = 'pending_approval')
      OR (
        OLD."status" = 'pending_approval'
        AND NEW."status" IN ('approved', 'rejected')
      )
      OR (
        OLD."status" IN ('pending_approval', 'rejected', 'approved')
        AND NEW."status" = 'draft'
        AND NEW."revision_number" = OLD."revision_number" + 1
      )
      OR (OLD."status" = 'approved' AND NEW."status" = 'posted')
      OR (OLD."status" = 'posted' AND NEW."status" = 'approved')
    ) THEN
      RAISE EXCEPTION 'Invalid expense status transition from % to %',
        OLD."status", NEW."status";
    END IF;
  END IF;

  RETURN NEW;
END;
$$;
--> statement-breakpoint

CREATE TRIGGER "expenses_approval_workflow_guard"
  BEFORE UPDATE ON "public"."expenses"
  FOR EACH ROW EXECUTE FUNCTION "public"."guard_expense_approval_workflow"();
--> statement-breakpoint

CREATE OR REPLACE FUNCTION "public"."supersede_stale_expense_approval_rounds"()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = pg_catalog, public
AS $$
BEGIN
  IF NEW."revision_number" <> OLD."revision_number" THEN
    UPDATE "public"."expense_approval_rounds"
    SET "status" = 'superseded', "completed_at" = pg_catalog.now()
    WHERE "business_id" = OLD."business_id"
      AND "expense_id" = OLD."id"
      AND "revision_number" = OLD."revision_number"
      AND "status" = 'pending';
  END IF;
  RETURN NEW;
END;
$$;
--> statement-breakpoint

CREATE TRIGGER "expenses_supersede_stale_approval_rounds"
  AFTER UPDATE OF "revision_number" ON "public"."expenses"
  FOR EACH ROW EXECUTE FUNCTION "public"."supersede_stale_expense_approval_rounds"();
--> statement-breakpoint

CREATE OR REPLACE FUNCTION "public"."revise_expense_on_item_change"()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = pg_catalog, public
AS $$
DECLARE
  target_expense_id uuid;
  parent "public"."expenses"%ROWTYPE;
  changed boolean;
BEGIN
  IF TG_OP = 'UPDATE' THEN
    IF OLD."expense_id" IS DISTINCT FROM NEW."expense_id"
       OR OLD."business_id" IS DISTINCT FROM NEW."business_id" THEN
      RAISE EXCEPTION 'Expense items cannot be moved between expenses';
    END IF;
    changed :=
      OLD."description" IS DISTINCT FROM NEW."description"
      OR OLD."quantity" IS DISTINCT FROM NEW."quantity"
      OR OLD."unit_cost" IS DISTINCT FROM NEW."unit_cost"
      OR OLD."total_cost" IS DISTINCT FROM NEW."total_cost";
    IF NOT changed THEN
      RETURN NEW;
    END IF;
    target_expense_id := OLD."expense_id";
  ELSIF TG_OP = 'DELETE' THEN
    target_expense_id := OLD."expense_id";
  ELSE
    target_expense_id := NEW."expense_id";
  END IF;

  SELECT e.* INTO parent
  FROM "public"."expenses" e
  WHERE e."id" = target_expense_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Expense % does not exist', target_expense_id;
  END IF;
  IF parent."status" IN ('posted', 'voided') THEN
    RAISE EXCEPTION 'Cannot change items for an expense in % status',
      parent."status";
  END IF;

  UPDATE "public"."expenses"
  SET "revision_number" = "revision_number" + 1,
      "status" = 'draft',
      "updated_at" = pg_catalog.now()
  WHERE "id" = target_expense_id;

  IF TG_OP = 'DELETE' THEN
    RETURN OLD;
  END IF;
  RETURN NEW;
END;
$$;
--> statement-breakpoint

CREATE TRIGGER "expense_items_revision_guard"
  BEFORE INSERT OR UPDATE OR DELETE ON "public"."expense_items"
  FOR EACH ROW EXECUTE FUNCTION "public"."revise_expense_on_item_change"();
--> statement-breakpoint

CREATE OR REPLACE FUNCTION "public"."guard_expense_approval_round_creation"()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = pg_catalog, public
AS $$
DECLARE
  active_founder_count integer;
  one_share_founder_count integer;
  valid_submission boolean;
BEGIN
  PERFORM b."id"
  FROM "public"."businesses" b
  WHERE b."id" = NEW."business_id"
  FOR UPDATE;

  SELECT
    COUNT(*),
    COUNT(*) FILTER (WHERE bm."ownership_shares" = 1)
  INTO active_founder_count, one_share_founder_count
  FROM "public"."business_members" bm
  WHERE bm."business_id" = NEW."business_id"
    AND bm."role" = 'partner'
    AND bm."status" = 'active';

  SELECT EXISTS (
    SELECT 1
    FROM "public"."expenses" e
    INNER JOIN "public"."business_members" submitter
      ON submitter."business_id" = e."business_id"
      AND submitter."user_id" = NEW."submitted_by_user_id"
      AND submitter."role" = 'partner'
      AND submitter."status" = 'active'
    INNER JOIN "public"."business_members" creator
      ON creator."business_id" = e."business_id"
      AND creator."user_id" = e."created_by_user_id"
      AND creator."role" = 'partner'
      AND creator."status" = 'active'
      AND creator."ownership_shares" = 1
    WHERE e."id" = NEW."expense_id"
      AND e."business_id" = NEW."business_id"
      AND e."revision_number" = NEW."revision_number"
      AND e."status" = 'draft'
  ) INTO valid_submission;

  IF active_founder_count <> 3
     OR one_share_founder_count <> 3
     OR NOT valid_submission THEN
    RAISE EXCEPTION 'Approval rounds require a draft expense, its founder creator, and exactly three active one-share partners';
  END IF;
  RETURN NEW;
END;
$$;
--> statement-breakpoint

CREATE TRIGGER "expense_approval_rounds_create_guard"
  BEFORE INSERT ON "public"."expense_approval_rounds"
  FOR EACH ROW EXECUTE FUNCTION "public"."guard_expense_approval_round_creation"();
--> statement-breakpoint

CREATE OR REPLACE FUNCTION "public"."guard_expense_approval_round_write"()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = pg_catalog, public
AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'Expense approval rounds are retained permanently';
  END IF;

  IF NEW."id" IS DISTINCT FROM OLD."id"
     OR NEW."business_id" IS DISTINCT FROM OLD."business_id"
     OR NEW."expense_id" IS DISTINCT FROM OLD."expense_id"
     OR NEW."revision_number" IS DISTINCT FROM OLD."revision_number"
     OR NEW."submitted_by_user_id" IS DISTINCT FROM OLD."submitted_by_user_id"
     OR NEW."idempotency_key" IS DISTINCT FROM OLD."idempotency_key"
     OR NEW."submitted_at" IS DISTINCT FROM OLD."submitted_at"
     OR NEW."created_at" IS DISTINCT FROM OLD."created_at" THEN
    RAISE EXCEPTION 'Expense approval round identity is immutable';
  END IF;

  IF OLD."status" <> 'pending'
     OR NEW."status" NOT IN ('approved', 'rejected', 'superseded')
     OR NEW."completed_at" IS NULL THEN
    RAISE EXCEPTION 'Expense approval round status is immutable once completed';
  END IF;
  RETURN NEW;
END;
$$;
--> statement-breakpoint

CREATE TRIGGER "expense_approval_rounds_write_guard"
  BEFORE UPDATE OR DELETE ON "public"."expense_approval_rounds"
  FOR EACH ROW EXECUTE FUNCTION "public"."guard_expense_approval_round_write"();
--> statement-breakpoint

CREATE OR REPLACE FUNCTION "public"."guard_expense_approval_write"()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = pg_catalog, public
AS $$
DECLARE
  founder_is_active boolean;
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'Expense approval decisions are retained permanently';
  END IF;

  IF TG_OP = 'INSERT' THEN
    IF NEW."decision" <> 'pending' OR NEW."decided_at" IS NOT NULL THEN
      RAISE EXCEPTION 'Approval records must begin pending';
    END IF;
    SELECT EXISTS (
      SELECT 1
      FROM "public"."business_members" bm
      WHERE bm."business_id" = NEW."business_id"
        AND bm."user_id" = NEW."founder_user_id"
        AND bm."role" = 'partner'
        AND bm."status" = 'active'
        AND bm."ownership_shares" = 1
    ) INTO founder_is_active;
    IF NOT founder_is_active THEN
      RAISE EXCEPTION 'Approval founder must be an active one-share partner';
    END IF;
    RETURN NEW;
  END IF;

  IF OLD."decision" <> 'pending'
     OR NEW."id" IS DISTINCT FROM OLD."id"
     OR NEW."business_id" IS DISTINCT FROM OLD."business_id"
     OR NEW."approval_round_id" IS DISTINCT FROM OLD."approval_round_id"
     OR NEW."expense_id" IS DISTINCT FROM OLD."expense_id"
     OR NEW."expense_revision_number" IS DISTINCT FROM OLD."expense_revision_number"
     OR NEW."founder_user_id" IS DISTINCT FROM OLD."founder_user_id"
     OR NEW."created_at" IS DISTINCT FROM OLD."created_at"
     OR NEW."decision" NOT IN ('approved', 'rejected')
     OR NEW."decided_at" IS NULL THEN
    RAISE EXCEPTION 'A pending approval may be decided exactly once';
  END IF;
  NEW."updated_at" := pg_catalog.now();
  RETURN NEW;
END;
$$;
--> statement-breakpoint

CREATE TRIGGER "expense_approvals_write_guard"
  BEFORE INSERT OR UPDATE OR DELETE ON "public"."expense_approvals"
  FOR EACH ROW EXECUTE FUNCTION "public"."guard_expense_approval_write"();
--> statement-breakpoint

CREATE OR REPLACE FUNCTION "public"."assert_expense_approval_count"(
  "target_round_id" uuid
)
RETURNS void
LANGUAGE plpgsql
SET search_path = pg_catalog, public
AS $$
DECLARE
  found_round boolean;
  actual_count integer;
BEGIN
  SELECT EXISTS (
    SELECT 1
    FROM "public"."expense_approval_rounds" r
    WHERE r."id" = target_round_id
  ) INTO found_round;
  IF NOT found_round THEN
    RETURN;
  END IF;

  SELECT COUNT(*) INTO actual_count
  FROM "public"."expense_approvals" a
  WHERE a."approval_round_id" = target_round_id;
  IF actual_count <> 3 THEN
    RAISE EXCEPTION 'Approval round % must have exactly three records (found %)',
      target_round_id, actual_count;
  END IF;
END;
$$;
--> statement-breakpoint

CREATE OR REPLACE FUNCTION "public"."check_expense_approval_round_insert"()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = pg_catalog, public
AS $$
BEGIN
  PERFORM "public"."assert_expense_approval_count"(NEW."id");
  RETURN NULL;
END;
$$;
--> statement-breakpoint

CREATE OR REPLACE FUNCTION "public"."check_expense_approval_record_insert"()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = pg_catalog, public
AS $$
BEGIN
  PERFORM "public"."assert_expense_approval_count"(NEW."approval_round_id");
  RETURN NULL;
END;
$$;
--> statement-breakpoint

CREATE CONSTRAINT TRIGGER "expense_approval_rounds_exactly_three_approvals"
  AFTER INSERT ON "public"."expense_approval_rounds"
  DEFERRABLE INITIALLY DEFERRED
  FOR EACH ROW EXECUTE FUNCTION "public"."check_expense_approval_round_insert"();
--> statement-breakpoint

CREATE CONSTRAINT TRIGGER "expense_approvals_exactly_three_per_round"
  AFTER INSERT ON "public"."expense_approvals"
  DEFERRABLE INITIALLY DEFERRED
  FOR EACH ROW EXECUTE FUNCTION "public"."check_expense_approval_record_insert"();
--> statement-breakpoint

CREATE OR REPLACE FUNCTION "public"."assert_expense_approval_state"(
  "target_expense_id" uuid
)
RETURNS void
LANGUAGE plpgsql
SET search_path = pg_catalog, public
AS $$
DECLARE
  target "public"."expenses"%ROWTYPE;
  valid_round boolean;
BEGIN
  SELECT e.* INTO target
  FROM "public"."expenses" e
  WHERE e."id" = target_expense_id;
  IF NOT FOUND THEN
    RETURN;
  END IF;

  IF target."status" = 'pending_approval' THEN
    SELECT EXISTS (
      SELECT 1
      FROM "public"."expense_approval_rounds" r
      WHERE r."business_id" = target."business_id"
        AND r."expense_id" = target."id"
        AND r."revision_number" = target."revision_number"
        AND r."status" = 'pending'
        AND (SELECT COUNT(*) FROM "public"."expense_approvals" a
             WHERE a."approval_round_id" = r."id") = 3
        AND EXISTS (
          SELECT 1 FROM "public"."expense_approvals" a
          WHERE a."approval_round_id" = r."id"
            AND a."founder_user_id" = target."created_by_user_id"
        )
    ) INTO valid_round;
    IF NOT valid_round THEN
      RAISE EXCEPTION 'Pending expenses require three approvals for the current revision';
    END IF;
  ELSIF target."status" IN ('approved', 'rejected') THEN
    SELECT EXISTS (
      SELECT 1
      FROM "public"."expense_approval_rounds" r
      WHERE r."business_id" = target."business_id"
        AND r."expense_id" = target."id"
        AND r."revision_number" = target."revision_number"
        AND r."status" = target."status"
        AND (SELECT COUNT(*) FROM "public"."expense_approvals" a
             WHERE a."approval_round_id" = r."id") = 3
        AND EXISTS (
          SELECT 1 FROM "public"."expense_approvals" a
          WHERE a."approval_round_id" = r."id"
            AND a."founder_user_id" = target."created_by_user_id"
        )
        AND (
          (target."status" = 'approved' AND NOT EXISTS (
            SELECT 1 FROM "public"."expense_approvals" a
            WHERE a."approval_round_id" = r."id"
              AND a."decision" <> 'approved'
          ))
          OR
          (target."status" = 'rejected' AND EXISTS (
            SELECT 1 FROM "public"."expense_approvals" a
            WHERE a."approval_round_id" = r."id"
              AND a."decision" = 'rejected'
          ))
        )
    ) INTO valid_round;
    IF NOT valid_round THEN
      RAISE EXCEPTION 'Expense approval status does not match its completed approval round';
    END IF;
  END IF;
END;
$$;
--> statement-breakpoint

CREATE OR REPLACE FUNCTION "public"."check_expense_approval_state_trigger"()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = pg_catalog, public
AS $$
BEGIN
  PERFORM "public"."assert_expense_approval_state"(NEW."id");
  RETURN NULL;
END;
$$;
--> statement-breakpoint

CREATE CONSTRAINT TRIGGER "expenses_approval_state_consistency"
  AFTER INSERT OR UPDATE ON "public"."expenses"
  DEFERRABLE INITIALLY DEFERRED
  FOR EACH ROW EXECUTE FUNCTION "public"."check_expense_approval_state_trigger"();
--> statement-breakpoint

ALTER TABLE "public"."expense_approval_rounds" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "public"."expense_approvals" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint

CREATE POLICY "expense_approval_rounds_select_partner"
  ON "public"."expense_approval_rounds"
  FOR SELECT
  TO authenticated
  USING (
    "public"."has_business_role"(
      "business_id",
      ARRAY['partner']::"public"."member_role"[]
    )
  );
--> statement-breakpoint

CREATE POLICY "expense_approvals_select_partner"
  ON "public"."expense_approvals"
  FOR SELECT
  TO authenticated
  USING (
    "public"."has_business_role"(
      "business_id",
      ARRAY['partner']::"public"."member_role"[]
    )
  );
