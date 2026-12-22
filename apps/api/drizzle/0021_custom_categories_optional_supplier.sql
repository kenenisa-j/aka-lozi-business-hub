-- 1. A purchase request may be made before a supplier is chosen.
ALTER TABLE "public"."purchase_orders" ALTER COLUMN "supplier_id" DROP NOT NULL;--> statement-breakpoint

-- 2. Item categories become a list each business manages (was a fixed list of 8).
ALTER TABLE "public"."inventory_items" ALTER COLUMN "category" TYPE text USING "category"::text;--> statement-breakpoint
ALTER TABLE "public"."purchase_order_items" ALTER COLUMN "category" TYPE text USING "category"::text;--> statement-breakpoint

CREATE TABLE IF NOT EXISTS "public"."item_categories" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "business_id" uuid NOT NULL,
  "key" text NOT NULL,
  "name" text NOT NULL,
  "is_active" boolean DEFAULT true NOT NULL,
  "created_by_user_id" uuid,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL,
  CONSTRAINT "item_categories_key_check" CHECK (length("key") BETWEEN 1 AND 60),
  CONSTRAINT "item_categories_name_check" CHECK (length(btrim("name")) BETWEEN 1 AND 60)
);--> statement-breakpoint
ALTER TABLE "public"."item_categories"
  ADD CONSTRAINT "item_categories_business_id_businesses_id_fk"
  FOREIGN KEY ("business_id") REFERENCES "public"."businesses"("id") ON DELETE RESTRICT ON UPDATE NO ACTION;--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "item_categories_business_key_idx" ON "public"."item_categories" USING btree ("business_id", "key");--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "item_categories_business_name_idx" ON "public"."item_categories" USING btree ("business_id", lower(btrim("name")));--> statement-breakpoint

-- Start every existing business with the original eight categories.
INSERT INTO "public"."item_categories" ("business_id", "key", "name")
SELECT b."id", d."key", d."name"
FROM "public"."businesses" b
CROSS JOIN (VALUES
  ('peanuts', 'Peanuts'),
  ('packaging_materials', 'Packaging materials'),
  ('jars_and_lids', 'Jars & lids'),
  ('labels', 'Labels'),
  ('other_raw_materials', 'Other raw materials'),
  ('production_equipment', 'Production equipment'),
  ('maintenance_materials', 'Maintenance materials'),
  ('other_business_supplies', 'Other business supplies')
) AS d("key", "name")
ON CONFLICT DO NOTHING;--> statement-breakpoint

ALTER TABLE "public"."item_categories" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY "item_categories_select_member" ON "public"."item_categories"
  FOR SELECT TO authenticated
  USING ("public"."is_active_business_member"("business_id"));
