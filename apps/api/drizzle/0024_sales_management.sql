-- 0024_sales_management.sql  (Phase 2: Sales Management)
-- ADDITIVE ONLY. No table is dropped, truncated or recreated, no row is deleted.
-- Two existing CHECK constraints are replaced by wider ones (all existing rows still satisfy them).

-- ---------------------------------------------------------------------------
-- 1. Chart of accounts: 1050 and 5300 for every business
-- ---------------------------------------------------------------------------
SET LOCAL row_security = off;--> statement-breakpoint

INSERT INTO "public"."chart_of_accounts" (
  "business_id", "account_code", "name", "account_type", "system_key", "is_system_account", "is_active"
)
SELECT b."id", '1050', 'Sales cash held by operators',
       'asset'::"public"."ledger_account_type", 'operator_cash_held', TRUE, TRUE
  FROM "public"."businesses" AS b
ON CONFLICT DO NOTHING;--> statement-breakpoint

INSERT INTO "public"."chart_of_accounts" (
  "business_id", "account_code", "name", "account_type", "system_key", "is_system_account", "is_active"
)
SELECT b."id", '5300', 'Cash over and short',
       'expense'::"public"."ledger_account_type", 'cash_over_short', TRUE, TRUE
  FROM "public"."businesses" AS b
ON CONFLICT DO NOTHING;--> statement-breakpoint

DO $$
BEGIN
  IF EXISTS (
    SELECT 1
      FROM "public"."businesses" AS b
      CROSS JOIN (VALUES ('operator_cash_held', 'asset'), ('cash_over_short', 'expense')) AS want(system_key, account_type)
      LEFT JOIN "public"."chart_of_accounts" AS a
        ON a."business_id" = b."id"
       AND a."system_key" = want.system_key
       AND a."account_type" = want.account_type::"public"."ledger_account_type"
       AND a."is_system_account" AND a."is_active"
     WHERE a."id" IS NULL
  ) THEN
    RAISE EXCEPTION 'Sales system accounts (1050 / 5300) are missing or incorrectly configured';
  END IF;
END;
$$;--> statement-breakpoint

-- ---------------------------------------------------------------------------
-- 2. Inventory movements: allow 'sale' and 'sale_void'
-- ---------------------------------------------------------------------------
ALTER TABLE "public"."inventory_stock_movements"
  DROP CONSTRAINT IF EXISTS "inventory_stock_movements_source_check",
  DROP CONSTRAINT IF EXISTS "inventory_stock_movements_movement_type_check";--> statement-breakpoint

ALTER TABLE "public"."inventory_stock_movements"
  ADD CONSTRAINT "inventory_stock_movements_source_check"
  CHECK ("source_type" IN (
    'supplier_goods_receipt', 'opening_stock', 'stock_adjustment',
    'stock_consumption', 'stock_movement_reversal',
    'sale', 'sale_void'
  )),
  ADD CONSTRAINT "inventory_stock_movements_movement_type_check"
  CHECK ("movement_type" IN (
    'goods_receipt', 'opening_stock', 'adjustment_increase', 'adjustment_decrease',
    'consumption', 'reversal',
    'sale', 'sale_void'
  )),
  -- direction rules for the new types: a sale always takes stock out, a void always puts it back
  ADD CONSTRAINT "inventory_stock_movements_sale_direction_check"
  CHECK (
    ("source_type" <> 'sale'      OR ("movement_type" = 'sale'      AND "quantity_delta" < 0))
    AND ("source_type" <> 'sale_void' OR ("movement_type" = 'sale_void' AND "quantity_delta" > 0))
  );--> statement-breakpoint
-- (the existing quantity check, the "balance_after >= 0" rule and the insert guard trigger stay in force)

-- ---------------------------------------------------------------------------
-- 3. sales
-- ---------------------------------------------------------------------------
CREATE TABLE "public"."sales" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "business_id" uuid NOT NULL REFERENCES "public"."businesses"("id") ON DELETE RESTRICT,
  "sale_number" bigint GENERATED ALWAYS AS IDENTITY NOT NULL,
  "client_sale_id" uuid NOT NULL,                 -- made on the phone; the duplicate guard
  "request_hash" text NOT NULL,                   -- same id + different content is rejected
  "operator_user_id" uuid NOT NULL,
  "payment_method" text NOT NULL,
  "total_amount" numeric(18, 2) NOT NULL,
  "status" text DEFAULT 'confirmed' NOT NULL,
  "sold_at" timestamp with time zone NOT NULL,    -- when the operator made the sale (phone clock)
  "recorded_at" timestamp with time zone DEFAULT now() NOT NULL, -- when the server confirmed it
  "journal_entry_id" uuid NOT NULL,               -- revenue entry
  "cogs_status" text NOT NULL,                    -- pending | posted | cancelled
  "cogs_amount" numeric(18, 2),
  "cogs_journal_entry_id" uuid,
  "cogs_posted_at" timestamp with time zone,
  "voided_at" timestamp with time zone,
  "voided_by_user_id" uuid,
  "void_reason" text,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  CONSTRAINT "sales_payment_method_check" CHECK ("payment_method" IN ('cash', 'bank_transfer', 'mobile_money')),
  CONSTRAINT "sales_status_check" CHECK ("status" IN ('confirmed', 'voided')),
  CONSTRAINT "sales_total_check" CHECK ("total_amount" > 0),
  CONSTRAINT "sales_request_hash_check" CHECK ("request_hash" ~ '^[0-9a-f]{64}$'),
  CONSTRAINT "sales_cogs_state_check" CHECK (
    ("cogs_status" = 'pending' AND "cogs_journal_entry_id" IS NULL AND "cogs_posted_at" IS NULL)
    OR ("cogs_status" = 'cancelled' AND "cogs_journal_entry_id" IS NULL AND "cogs_posted_at" IS NULL)
    OR ("cogs_status" = 'posted' AND "cogs_journal_entry_id" IS NOT NULL AND "cogs_amount" IS NOT NULL AND "cogs_posted_at" IS NOT NULL)
  ),
  CONSTRAINT "sales_void_state_check" CHECK (
    ("status" = 'confirmed' AND "voided_at" IS NULL)
    OR ("status" = 'voided' AND "voided_at" IS NOT NULL AND "void_reason" IS NOT NULL)
  )
);--> statement-breakpoint

CREATE UNIQUE INDEX "sales_id_business_idx" ON "public"."sales" ("id", "business_id");--> statement-breakpoint
CREATE UNIQUE INDEX "sales_business_client_sale_idx" ON "public"."sales" ("business_id", "client_sale_id");--> statement-breakpoint
CREATE UNIQUE INDEX "sales_business_number_idx" ON "public"."sales" ("business_id", "sale_number");--> statement-breakpoint
CREATE UNIQUE INDEX "sales_journal_entry_idx" ON "public"."sales" ("journal_entry_id");--> statement-breakpoint
CREATE UNIQUE INDEX "sales_cogs_journal_entry_idx" ON "public"."sales" ("cogs_journal_entry_id") WHERE "cogs_journal_entry_id" IS NOT NULL;--> statement-breakpoint
CREATE INDEX "sales_operator_date_idx" ON "public"."sales" ("business_id", "operator_user_id", "sold_at" DESC);--> statement-breakpoint
CREATE INDEX "sales_cogs_pending_idx" ON "public"."sales" ("business_id") WHERE "cogs_status" = 'pending';--> statement-breakpoint

ALTER TABLE "public"."sales"
  ADD CONSTRAINT "sales_journal_business_fk" FOREIGN KEY ("journal_entry_id", "business_id")
    REFERENCES "public"."journal_entries"("id", "business_id") ON DELETE RESTRICT,
  ADD CONSTRAINT "sales_cogs_journal_business_fk" FOREIGN KEY ("cogs_journal_entry_id", "business_id")
    REFERENCES "public"."journal_entries"("id", "business_id") ON DELETE RESTRICT;--> statement-breakpoint

-- ---------------------------------------------------------------------------
-- 4. sale_lines
-- ---------------------------------------------------------------------------
CREATE TABLE "public"."sale_lines" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "business_id" uuid NOT NULL REFERENCES "public"."businesses"("id") ON DELETE RESTRICT,
  "sale_id" uuid NOT NULL,
  "product_id" uuid NOT NULL REFERENCES "public"."sellable_products"("id") ON DELETE RESTRICT,
  "inventory_item_id" uuid NOT NULL REFERENCES "public"."inventory_items"("id") ON DELETE RESTRICT,
  "product_name" text NOT NULL,                   -- copied so history survives later renames
  "size_label" text NOT NULL,
  "quantity" numeric(14, 3) NOT NULL,
  "unit_price" numeric(18, 2) NOT NULL,           -- price actually charged, copied at sale time
  "line_total" numeric(18, 2) NOT NULL,
  "inventory_movement_id" uuid NOT NULL REFERENCES "public"."inventory_stock_movements"("id") ON DELETE RESTRICT,
  "unit_cost" numeric(18, 4),                     -- average cost used for COGS (null while cost pending)
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  CONSTRAINT "sale_lines_sale_fk" FOREIGN KEY ("sale_id", "business_id")
    REFERENCES "public"."sales"("id", "business_id") ON DELETE RESTRICT,
  CONSTRAINT "sale_lines_quantity_check" CHECK ("quantity" > 0),
  CONSTRAINT "sale_lines_price_check" CHECK ("unit_price" > 0),
  CONSTRAINT "sale_lines_total_check" CHECK ("line_total" = round("quantity" * "unit_price", 2))
);--> statement-breakpoint

CREATE INDEX "sale_lines_sale_idx" ON "public"."sale_lines" ("business_id", "sale_id");--> statement-breakpoint
CREATE UNIQUE INDEX "sale_lines_movement_idx" ON "public"."sale_lines" ("inventory_movement_id");--> statement-breakpoint

-- ---------------------------------------------------------------------------
-- 5. A sale can never be deleted, and its money facts can never be edited.
--    Only the cost-posting fields (pending -> posted, once) and the void fields may change.
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION "public"."sales_protect_rows"()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public, pg_temp
AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'Sales cannot be deleted';
  END IF;
  IF TG_TABLE_NAME = 'sale_lines' THEN
    -- the only allowed change: fill in the cost once, when it becomes known
    IF OLD."unit_cost" IS NULL AND NEW."unit_cost" IS NOT NULL
       AND NEW."id" = OLD."id" AND NEW."sale_id" = OLD."sale_id" AND NEW."business_id" = OLD."business_id"
       AND NEW."product_id" = OLD."product_id" AND NEW."inventory_item_id" = OLD."inventory_item_id"
       AND NEW."quantity" = OLD."quantity" AND NEW."unit_price" = OLD."unit_price"
       AND NEW."line_total" = OLD."line_total" AND NEW."inventory_movement_id" = OLD."inventory_movement_id"
       AND NEW."product_name" = OLD."product_name" AND NEW."size_label" = OLD."size_label" THEN
      RETURN NEW;
    END IF;
    RAISE EXCEPTION 'Sale lines cannot be changed';
  END IF;
  IF NEW."id" <> OLD."id" OR NEW."business_id" <> OLD."business_id"
     OR NEW."client_sale_id" <> OLD."client_sale_id" OR NEW."request_hash" <> OLD."request_hash"
     OR NEW."operator_user_id" <> OLD."operator_user_id" OR NEW."payment_method" <> OLD."payment_method"
     OR NEW."total_amount" <> OLD."total_amount" OR NEW."sold_at" <> OLD."sold_at"
     OR NEW."journal_entry_id" <> OLD."journal_entry_id" OR NEW."sale_number" <> OLD."sale_number" THEN
    RAISE EXCEPTION 'A recorded sale cannot be changed';
  END IF;
  IF OLD."cogs_status" = 'posted' AND (
       NEW."cogs_status" <> 'posted'
       OR NEW."cogs_journal_entry_id" IS DISTINCT FROM OLD."cogs_journal_entry_id"
       OR NEW."cogs_amount" IS DISTINCT FROM OLD."cogs_amount") THEN
    RAISE EXCEPTION 'Sale cost has already been posted';
  END IF;
  IF OLD."status" = 'voided' AND NEW."status" <> 'voided' THEN
    RAISE EXCEPTION 'A voided sale cannot be restored';
  END IF;
  RETURN NEW;
END;
$$;--> statement-breakpoint

CREATE TRIGGER "sales_protect_rows" BEFORE UPDATE OR DELETE ON "public"."sales"
  FOR EACH ROW EXECUTE FUNCTION "public"."sales_protect_rows"();--> statement-breakpoint
CREATE TRIGGER "sale_lines_protect_rows" BEFORE UPDATE OR DELETE ON "public"."sale_lines"
  FOR EACH ROW EXECUTE FUNCTION "public"."sales_protect_rows"();--> statement-breakpoint

-- ---------------------------------------------------------------------------
-- 6. Row level security: an operator reads only their own sales; founders read all.
--    All writes go through the backend (no insert/update/delete policy for clients).
-- ---------------------------------------------------------------------------
ALTER TABLE "public"."sales" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "public"."sale_lines" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint

CREATE POLICY "sales_select_founder_or_own" ON "public"."sales"
  FOR SELECT TO authenticated
  USING (
    "public"."is_active_business_member"("business_id")
    OR ("operator_user_id" = auth.uid() AND "public"."is_active_business_member_any_role"("business_id"))
  );--> statement-breakpoint

CREATE POLICY "sale_lines_select_founder_or_own" ON "public"."sale_lines"
  FOR SELECT TO authenticated
  USING (
    "public"."is_active_business_member"("business_id")
    OR EXISTS (
      SELECT 1 FROM "public"."sales" s
       WHERE s."id" = "sale_lines"."sale_id" AND s."business_id" = "sale_lines"."business_id"
         AND s."operator_user_id" = auth.uid()
         AND "public"."is_active_business_member_any_role"(s."business_id")
    )
  );--> statement-breakpoint

-- ---------------------------------------------------------------------------
-- 7. Hide founders' profiles (names, phone numbers) from sales operators.
--    An active sales operator can read only their own profile row.
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION "public"."is_active_sales_operator"()
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
  SELECT EXISTS (
    SELECT 1 FROM "public"."business_members" bm
     WHERE bm."user_id" = auth.uid()
       AND bm."status" = 'active'
       AND bm."role"::text = 'sales_operator'
  );
$$;--> statement-breakpoint

REVOKE ALL ON FUNCTION "public"."is_active_sales_operator"() FROM PUBLIC, anon;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION "public"."is_active_sales_operator"() TO authenticated, service_role;--> statement-breakpoint

DROP POLICY "profiles_select_own_or_comember" ON "public"."profiles";--> statement-breakpoint
CREATE POLICY "profiles_select_own_or_comember" ON "public"."profiles"
  FOR SELECT TO authenticated
  USING (
    auth.uid() = "id"
    OR (
      "public"."shares_business_with"("id")
      AND NOT "public"."is_active_sales_operator"()
    )
  );
