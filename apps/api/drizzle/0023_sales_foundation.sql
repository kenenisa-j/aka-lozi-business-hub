-- Sales Operator, Phase 1 (step 2 of 2): permissions, products, prices, invitations.
-- Additive only. Nothing is dropped, reshaped or deleted. Apply AFTER 0022 has committed.

-- 1. Permissions. A sales operator gets ONLY these three. Partners, managers and
--    accountants may also view the product list.
INSERT INTO "public"."role_permissions" ("role", "permission_key")
VALUES
  ('sales_operator', 'products.view'),
  ('sales_operator', 'sales.record'),
  ('sales_operator', 'sales.view_own'),
  ('partner', 'products.view'),
  ('manager', 'products.view'),
  ('accountant', 'products.view')
ON CONFLICT ("role", "permission_key") DO NOTHING;--> statement-breakpoint

-- 2. Products sold (one row per size), linked to the finished-goods inventory item.
CREATE TABLE "public"."sellable_products" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "business_id" uuid NOT NULL REFERENCES "public"."businesses"("id") ON DELETE RESTRICT,
  "inventory_item_id" uuid NOT NULL REFERENCES "public"."inventory_items"("id") ON DELETE RESTRICT,
  "name" text NOT NULL,
  "size_label" text NOT NULL,
  "unit_label" text DEFAULT 'jar' NOT NULL,
  "is_active" boolean DEFAULT true NOT NULL,
  "created_by_user_id" uuid NOT NULL,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL,
  CONSTRAINT "sellable_products_name_check" CHECK (length(btrim("name")) BETWEEN 1 AND 120),
  CONSTRAINT "sellable_products_size_check" CHECK (length(btrim("size_label")) BETWEEN 1 AND 40)
);--> statement-breakpoint
CREATE UNIQUE INDEX "sellable_products_item_idx" ON "public"."sellable_products" ("inventory_item_id");--> statement-breakpoint
CREATE UNIQUE INDEX "sellable_products_name_size_idx"
  ON "public"."sellable_products" ("business_id", lower(btrim("name")), lower(btrim("size_label")));--> statement-breakpoint

-- 3. Price history. Rows are never changed or removed: a new price is a new row.
CREATE TABLE "public"."product_prices" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "business_id" uuid NOT NULL REFERENCES "public"."businesses"("id") ON DELETE RESTRICT,
  "product_id" uuid NOT NULL REFERENCES "public"."sellable_products"("id") ON DELETE RESTRICT,
  "price" numeric(18, 2) NOT NULL,
  "currency" text DEFAULT 'ETB' NOT NULL,
  "effective_from" timestamp with time zone DEFAULT now() NOT NULL,
  "created_by_user_id" uuid NOT NULL,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  CONSTRAINT "product_prices_price_check" CHECK ("price" > 0)
);--> statement-breakpoint
CREATE INDEX "product_prices_product_idx" ON "public"."product_prices" ("product_id", "effective_from");--> statement-breakpoint

CREATE OR REPLACE FUNCTION "public"."product_prices_immutable"()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  RAISE EXCEPTION 'product_prices rows cannot be changed or deleted; add a new price instead';
END;
$$;--> statement-breakpoint
CREATE TRIGGER "product_prices_no_update_delete"
  BEFORE UPDATE OR DELETE ON "public"."product_prices"
  FOR EACH ROW EXECUTE FUNCTION "public"."product_prices_immutable"();--> statement-breakpoint

-- 4. Single-use invitation codes (only a hash of the code is stored).
CREATE TABLE "public"."operator_invites" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "business_id" uuid NOT NULL REFERENCES "public"."businesses"("id") ON DELETE RESTRICT,
  "role" text DEFAULT 'sales_operator' NOT NULL,
  "label" text,
  "code_hash" text NOT NULL,
  "code_hint" text NOT NULL,
  "created_by_user_id" uuid NOT NULL,
  "expires_at" timestamp with time zone NOT NULL,
  "accepted_by_user_id" uuid,
  "accepted_at" timestamp with time zone,
  "revoked_at" timestamp with time zone,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  CONSTRAINT "operator_invites_role_check" CHECK ("role" = 'sales_operator')
);--> statement-breakpoint
CREATE UNIQUE INDEX "operator_invites_code_hash_idx" ON "public"."operator_invites" ("code_hash");--> statement-breakpoint
CREATE INDEX "operator_invites_business_idx" ON "public"."operator_invites" ("business_id", "created_at");--> statement-breakpoint

-- 5. Keep sales operators away from founder data even through direct database
--    access (not just through the API). Every existing table policy calls
--    is_active_business_member(); that function now answers "no" for a sales
--    operator. No existing user has this role, so nobody's access changes today.
--    The new function below serves the tables an operator may read.
CREATE OR REPLACE FUNCTION "public"."is_active_business_member_any_role"("target_business_id" uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
  SELECT EXISTS (
    SELECT 1 FROM "public"."business_members" bm
    WHERE bm."business_id" = "target_business_id"
      AND bm."user_id" = auth.uid()
      AND bm."status" = 'active'
  );
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION "public"."is_active_business_member_any_role"(uuid) FROM PUBLIC, anon;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION "public"."is_active_business_member_any_role"(uuid) TO authenticated, service_role;--> statement-breakpoint

CREATE OR REPLACE FUNCTION "public"."is_active_business_member"("target_business_id" uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
  SELECT EXISTS (
    SELECT 1 FROM "public"."business_members" bm
    WHERE bm."business_id" = "target_business_id"
      AND bm."user_id" = auth.uid()
      AND bm."status" = 'active'
      AND bm."role"::text <> 'sales_operator'
  );
$$;--> statement-breakpoint

-- 6. Row-level security on the new tables. The API uses a privileged connection;
--    these rules guard direct access. Invitations have no client policy at all.
ALTER TABLE "public"."sellable_products" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "public"."product_prices" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "public"."operator_invites" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY "sellable_products_member_select" ON "public"."sellable_products"
  FOR SELECT TO authenticated USING ("public"."is_active_business_member_any_role"("business_id"));--> statement-breakpoint
CREATE POLICY "product_prices_member_select" ON "public"."product_prices"
  FOR SELECT TO authenticated USING ("public"."is_active_business_member_any_role"("business_id"));
