-- ============================================================================
-- AKA LOZI — Phase 2.2: Finance Accounts & Expenses Security, Triggers & RLS
-- ============================================================================

-- 1. SUPABASE AUTH FOREIGN KEY FOR expenses.created_by_user_id
ALTER TABLE "public"."expenses"
  ADD CONSTRAINT "expenses_created_by_user_id_auth_users_fk"
  FOREIGN KEY ("created_by_user_id") REFERENCES "auth"."users"("id") ON DELETE RESTRICT;

-- 2. AUTOMATIC updated_at TRIGGERS
CREATE TRIGGER "financial_accounts_set_updated_at"
  BEFORE UPDATE ON "public"."financial_accounts"
  FOR EACH ROW EXECUTE FUNCTION "public"."set_updated_at"();

CREATE TRIGGER "expense_categories_set_updated_at"
  BEFORE UPDATE ON "public"."expense_categories"
  FOR EACH ROW EXECUTE FUNCTION "public"."set_updated_at"();

CREATE TRIGGER "expenses_set_updated_at"
  BEFORE UPDATE ON "public"."expenses"
  FOR EACH ROW EXECUTE FUNCTION "public"."set_updated_at"();

CREATE TRIGGER "expense_items_set_updated_at"
  BEFORE UPDATE ON "public"."expense_items"
  FOR EACH ROW EXECUTE FUNCTION "public"."set_updated_at"();

-- 3. IMMUTABILITY PROTECTION FOR POSTED/VOIDED EXPENSES & THEIR ITEMS
CREATE OR REPLACE FUNCTION "public"."prevent_posted_expense_mutation"()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = pg_catalog, public
AS $$
BEGIN
  IF OLD."status" IN ('posted', 'voided') THEN
    RAISE EXCEPTION 'Cannot % expense % in % status; use reversal/adjustment instead',
      TG_OP, OLD."id", OLD."status";
  END IF;
  IF TG_OP = 'DELETE' THEN
    RETURN OLD;
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER "expenses_protect_posted"
  BEFORE UPDATE OR DELETE ON "public"."expenses"
  FOR EACH ROW EXECUTE FUNCTION "public"."prevent_posted_expense_mutation"();

CREATE OR REPLACE FUNCTION "public"."prevent_posted_expense_item_mutation"()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = pg_catalog, public
AS $$
DECLARE
  target_expense_id uuid;
  parent_status "public"."expense_status";
BEGIN
  IF TG_OP = 'DELETE' THEN
    target_expense_id := OLD."expense_id";
  ELSE
    target_expense_id := NEW."expense_id";
  END IF;

  SELECT e."status" INTO parent_status
  FROM "public"."expenses" e
  WHERE e."id" = target_expense_id;

  IF parent_status IN ('posted', 'voided') THEN
    RAISE EXCEPTION 'Cannot % expense item for % expense %',
      TG_OP, parent_status, target_expense_id;
  END IF;

  IF TG_OP = 'UPDATE' AND OLD."expense_id" IS DISTINCT FROM NEW."expense_id" THEN
    SELECT e."status" INTO parent_status
    FROM "public"."expenses" e
    WHERE e."id" = OLD."expense_id";

    IF parent_status IN ('posted', 'voided') THEN
      RAISE EXCEPTION 'Cannot move expense item away from % expense %',
        parent_status, OLD."expense_id";
    END IF;
  END IF;

  IF TG_OP = 'DELETE' THEN
    RETURN OLD;
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER "expense_items_protect_posted"
  BEFORE INSERT OR UPDATE OR DELETE ON "public"."expense_items"
  FOR EACH ROW EXECUTE FUNCTION "public"."prevent_posted_expense_item_mutation"();

-- 4. ENABLE ROW LEVEL SECURITY ON PHASE 2.2 TABLES
ALTER TABLE "public"."financial_accounts" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "public"."expense_categories" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "public"."expenses" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "public"."expense_items" ENABLE ROW LEVEL SECURITY;

-- 5. RLS POLICIES (READ-ONLY FOR CLIENTS; ALL MUTATIONS BACKEND-ONLY)

-- financial_accounts: readable only by roles with finance.view (partner, manager, accountant).
CREATE POLICY "financial_accounts_select_finance_viewer"
  ON "public"."financial_accounts"
  FOR SELECT
  TO authenticated
  USING (
    "public"."has_business_role"(
      "business_id",
      ARRAY['partner', 'manager', 'accountant']::"public"."member_role"[]
    )
  );

-- expense_categories: readable by active business members (needed when creating expenses).
CREATE POLICY "expense_categories_select_active_member"
  ON "public"."expense_categories"
  FOR SELECT
  TO authenticated
  USING ("public"."is_active_business_member"("business_id"));

-- expenses: readable by finance/expense viewers (partner, manager, accountant) or the creator.
CREATE POLICY "expenses_select_authorized"
  ON "public"."expenses"
  FOR SELECT
  TO authenticated
  USING (
    "public"."has_business_role"(
      "business_id",
      ARRAY['partner', 'manager', 'accountant']::"public"."member_role"[]
    )
    OR (
      "public"."is_active_business_member"("business_id")
      AND "created_by_user_id" = auth.uid()
    )
  );

-- expense_items: readable by finance/expense viewers or creator of parent expense.
CREATE POLICY "expense_items_select_authorized"
  ON "public"."expense_items"
  FOR SELECT
  TO authenticated
  USING (
    "public"."has_business_role"(
      "business_id",
      ARRAY['partner', 'manager', 'accountant']::"public"."member_role"[]
    )
    OR EXISTS (
      SELECT 1
      FROM "public"."expenses" e
      WHERE e."id" = "expense_items"."expense_id"
        AND e."business_id" = "expense_items"."business_id"
        AND e."created_by_user_id" = auth.uid()
        AND "public"."is_active_business_member"("expense_items"."business_id")
    )
  );
