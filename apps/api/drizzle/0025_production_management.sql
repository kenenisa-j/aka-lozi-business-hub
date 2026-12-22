-- 0025_production_management.sql  (Module 3: Production Management)
-- ADDITIVE ONLY. No table is dropped, truncated or recreated, no row is deleted.
-- Two stock-movement CHECK constraints are replaced by wider ones (existing rows still satisfy them).

-- 1. Permissions: founders (partner) and managers run production. Sales operators get none.
INSERT INTO "public"."role_permissions" ("role", "permission_key")
VALUES
  ('partner', 'production.view'),
  ('partner', 'production.manage'),
  ('manager', 'production.view'),
  ('manager', 'production.manage')
ON CONFLICT ("role", "permission_key") DO NOTHING;--> statement-breakpoint

-- 2. Stock movements: production consumption, output, loss and reversal.
ALTER TABLE "public"."inventory_stock_movements"
  DROP CONSTRAINT IF EXISTS "inventory_stock_movements_source_check",
  DROP CONSTRAINT IF EXISTS "inventory_stock_movements_movement_type_check";--> statement-breakpoint

ALTER TABLE "public"."inventory_stock_movements"
  ADD CONSTRAINT "inventory_stock_movements_source_check"
  CHECK ("source_type" IN (
    'supplier_goods_receipt', 'opening_stock', 'stock_adjustment',
    'stock_consumption', 'stock_movement_reversal',
    'sale', 'sale_void',
    'production_consumption', 'production_output', 'production_loss', 'production_reversal'
  )),
  ADD CONSTRAINT "inventory_stock_movements_movement_type_check"
  CHECK ("movement_type" IN (
    'goods_receipt', 'opening_stock', 'adjustment_increase', 'adjustment_decrease',
    'consumption', 'reversal',
    'sale', 'sale_void',
    'production_consumption', 'production_output', 'production_loss', 'production_reversal'
  )),
  ADD CONSTRAINT "inventory_stock_movements_production_direction_check"
  CHECK (
    ("source_type" NOT IN ('production_consumption', 'production_loss')
       OR ("movement_type" = "source_type" AND "quantity_delta" < 0))
    AND ("source_type" <> 'production_output'
       OR ("movement_type" = 'production_output' AND "quantity_delta" > 0))
    AND ("source_type" <> 'production_reversal' OR "movement_type" = 'production_reversal')
  );--> statement-breakpoint

-- 3. Production batches
CREATE TABLE "public"."production_batches" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "business_id" uuid NOT NULL REFERENCES "public"."businesses"("id") ON DELETE RESTRICT,
  "batch_number" bigint GENERATED ALWAYS AS IDENTITY NOT NULL,
  "client_batch_id" uuid NOT NULL,                 -- made on the phone; the duplicate guard
  "content_hash" text NOT NULL,                    -- what was sent; same id + other content is refused once completed
  "product_name" text NOT NULL,
  "production_date" date NOT NULL,
  "notes" text,
  "responsible_name" text NOT NULL,
  "status" text DEFAULT 'draft' NOT NULL,
  "cost_status" text,                              -- set on completion: complete | incomplete
  "material_cost" numeric(18, 2),                  -- cost of what was used, only when complete
  "loss_journal_entry_id" uuid,                    -- expense entry for costed material losses
  "created_by_user_id" uuid NOT NULL,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL,
  "completed_by_user_id" uuid,
  "completed_at" timestamp with time zone,
  "reversed_by_user_id" uuid,
  "reversed_at" timestamp with time zone,
  "reversal_reason" text,
  "reversal_journal_entry_id" uuid,
  CONSTRAINT "production_batches_status_check" CHECK ("status" IN ('draft', 'completed', 'reversed')),
  CONSTRAINT "production_batches_cost_status_check" CHECK ("cost_status" IS NULL OR "cost_status" IN ('complete', 'incomplete')),
  CONSTRAINT "production_batches_name_check" CHECK (length(btrim("product_name")) BETWEEN 1 AND 120),
  CONSTRAINT "production_batches_responsible_check" CHECK (length(btrim("responsible_name")) BETWEEN 1 AND 120),
  CONSTRAINT "production_batches_state_check" CHECK (
    ("status" = 'draft' AND "completed_at" IS NULL AND "cost_status" IS NULL)
    OR ("status" IN ('completed', 'reversed') AND "completed_at" IS NOT NULL AND "completed_by_user_id" IS NOT NULL AND "cost_status" IS NOT NULL)
  ),
  CONSTRAINT "production_batches_reversal_check" CHECK (
    ("status" = 'reversed' AND "reversed_at" IS NOT NULL AND "reversal_reason" IS NOT NULL)
    OR ("status" <> 'reversed' AND "reversed_at" IS NULL)
  )
);--> statement-breakpoint

CREATE UNIQUE INDEX "production_batches_id_business_idx" ON "public"."production_batches" ("id", "business_id");--> statement-breakpoint
CREATE UNIQUE INDEX "production_batches_client_idx" ON "public"."production_batches" ("business_id", "client_batch_id");--> statement-breakpoint
CREATE UNIQUE INDEX "production_batches_number_idx" ON "public"."production_batches" ("business_id", "batch_number");--> statement-breakpoint
CREATE INDEX "production_batches_date_idx" ON "public"."production_batches" ("business_id", "production_date" DESC);--> statement-breakpoint

-- 4. What was used
CREATE TABLE "public"."production_materials" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "business_id" uuid NOT NULL REFERENCES "public"."businesses"("id") ON DELETE RESTRICT,
  "batch_id" uuid NOT NULL,
  "inventory_item_id" uuid NOT NULL REFERENCES "public"."inventory_items"("id") ON DELETE RESTRICT,
  "item_name" text NOT NULL,
  "quantity" numeric(14, 3) NOT NULL,
  "unit" text NOT NULL,
  "movement_id" uuid REFERENCES "public"."inventory_stock_movements"("id") ON DELETE RESTRICT,
  "total_cost" numeric(18, 2),
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  CONSTRAINT "production_materials_batch_fk" FOREIGN KEY ("batch_id", "business_id")
    REFERENCES "public"."production_batches"("id", "business_id") ON DELETE RESTRICT,
  CONSTRAINT "production_materials_quantity_check" CHECK ("quantity" > 0)
);--> statement-breakpoint
CREATE UNIQUE INDEX "production_materials_item_idx" ON "public"."production_materials" ("batch_id", "inventory_item_id");--> statement-breakpoint
CREATE UNIQUE INDEX "production_materials_movement_idx" ON "public"."production_materials" ("movement_id") WHERE "movement_id" IS NOT NULL;--> statement-breakpoint

-- 5. What came out (finished products; one line per sellable product and size)
CREATE TABLE "public"."production_outputs" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "business_id" uuid NOT NULL REFERENCES "public"."businesses"("id") ON DELETE RESTRICT,
  "batch_id" uuid NOT NULL,
  "product_id" uuid NOT NULL REFERENCES "public"."sellable_products"("id") ON DELETE RESTRICT,
  "inventory_item_id" uuid NOT NULL REFERENCES "public"."inventory_items"("id") ON DELETE RESTRICT,
  "product_name" text NOT NULL,
  "size_label" text NOT NULL,
  "containers" numeric(14, 3) NOT NULL,
  "total_weight_kg" numeric(14, 3) NOT NULL,
  "notes" text,
  "movement_id" uuid REFERENCES "public"."inventory_stock_movements"("id") ON DELETE RESTRICT,
  "total_cost" numeric(18, 2),
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  CONSTRAINT "production_outputs_batch_fk" FOREIGN KEY ("batch_id", "business_id")
    REFERENCES "public"."production_batches"("id", "business_id") ON DELETE RESTRICT,
  CONSTRAINT "production_outputs_containers_check" CHECK ("containers" > 0),
  CONSTRAINT "production_outputs_weight_check" CHECK ("total_weight_kg" >= 0)
);--> statement-breakpoint
CREATE UNIQUE INDEX "production_outputs_product_idx" ON "public"."production_outputs" ("batch_id", "product_id");--> statement-breakpoint
CREATE UNIQUE INDEX "production_outputs_movement_idx" ON "public"."production_outputs" ("movement_id") WHERE "movement_id" IS NOT NULL;--> statement-breakpoint

-- 6. Losses, recorded on their own with a reason
CREATE TABLE "public"."production_losses" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "business_id" uuid NOT NULL REFERENCES "public"."businesses"("id") ON DELETE RESTRICT,
  "batch_id" uuid NOT NULL,
  "loss_type" text NOT NULL,
  "inventory_item_id" uuid REFERENCES "public"."inventory_items"("id") ON DELETE RESTRICT, -- null: bulk/processing loss with no stock item
  "label" text NOT NULL,
  "quantity" numeric(14, 3) NOT NULL,
  "unit" text NOT NULL,
  "reason" text NOT NULL,
  "notes" text,
  "movement_id" uuid REFERENCES "public"."inventory_stock_movements"("id") ON DELETE RESTRICT,
  "total_cost" numeric(18, 2),
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  CONSTRAINT "production_losses_batch_fk" FOREIGN KEY ("batch_id", "business_id")
    REFERENCES "public"."production_batches"("id", "business_id") ON DELETE RESTRICT,
  CONSTRAINT "production_losses_type_check" CHECK ("loss_type" IN (
    'raw_material', 'ingredient', 'processing', 'spillage',
    'damaged_container', 'damaged_label', 'finished_product', 'other'
  )),
  CONSTRAINT "production_losses_quantity_check" CHECK ("quantity" > 0),
  CONSTRAINT "production_losses_reason_check" CHECK (length(btrim("reason")) BETWEEN 3 AND 500)
);--> statement-breakpoint
CREATE INDEX "production_losses_batch_idx" ON "public"."production_losses" ("batch_id");--> statement-breakpoint
CREATE UNIQUE INDEX "production_losses_movement_idx" ON "public"."production_losses" ("movement_id") WHERE "movement_id" IS NOT NULL;--> statement-breakpoint

-- 7. A completed batch is a record: never deleted, never silently edited.
--    Lines can change only while the batch is a draft (movement links are filled in just before completion).
CREATE OR REPLACE FUNCTION "public"."production_protect_batches"()
RETURNS trigger LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'Production batches cannot be deleted';
  END IF;
  IF OLD."status" <> 'draft' THEN
    IF OLD."status" = 'completed' AND NEW."status" = 'reversed'
       AND NEW."id" = OLD."id" AND NEW."business_id" = OLD."business_id"
       AND NEW."client_batch_id" = OLD."client_batch_id" AND NEW."batch_number" = OLD."batch_number"
       AND NEW."product_name" = OLD."product_name" AND NEW."production_date" = OLD."production_date"
       AND NEW."completed_at" = OLD."completed_at" AND NEW."cost_status" = OLD."cost_status"
       AND NEW."material_cost" IS NOT DISTINCT FROM OLD."material_cost"
       AND NEW."notes" IS NOT DISTINCT FROM OLD."notes" THEN
      RETURN NEW;
    END IF;
    RAISE EXCEPTION 'A completed production batch cannot be changed. Use a correction.';
  END IF;
  RETURN NEW;
END;
$$;--> statement-breakpoint
CREATE TRIGGER "production_batches_protect" BEFORE UPDATE OR DELETE ON "public"."production_batches"
  FOR EACH ROW EXECUTE FUNCTION "public"."production_protect_batches"();--> statement-breakpoint

CREATE OR REPLACE FUNCTION "public"."production_protect_lines"()
RETURNS trigger LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
DECLARE
  parent_status text;
  parent_id uuid;
  parent_business uuid;
BEGIN
  IF TG_OP = 'DELETE' THEN
    parent_id := OLD."batch_id"; parent_business := OLD."business_id";
  ELSE
    parent_id := NEW."batch_id"; parent_business := NEW."business_id";
  END IF;
  SELECT b."status" INTO parent_status FROM "public"."production_batches" b
   WHERE b."id" = parent_id AND b."business_id" = parent_business;
  IF parent_status IS DISTINCT FROM 'draft' THEN
    RAISE EXCEPTION 'The lines of a completed production batch cannot be changed. Use a correction.';
  END IF;
  RETURN CASE WHEN TG_OP = 'DELETE' THEN OLD ELSE NEW END;
END;
$$;--> statement-breakpoint
CREATE TRIGGER "production_materials_protect" BEFORE INSERT OR UPDATE OR DELETE ON "public"."production_materials"
  FOR EACH ROW EXECUTE FUNCTION "public"."production_protect_lines"();--> statement-breakpoint
CREATE TRIGGER "production_outputs_protect" BEFORE INSERT OR UPDATE OR DELETE ON "public"."production_outputs"
  FOR EACH ROW EXECUTE FUNCTION "public"."production_protect_lines"();--> statement-breakpoint
CREATE TRIGGER "production_losses_protect" BEFORE INSERT OR UPDATE OR DELETE ON "public"."production_losses"
  FOR EACH ROW EXECUTE FUNCTION "public"."production_protect_lines"();--> statement-breakpoint

-- 8. Row level security: founders and managers read; all writes go through the backend.
ALTER TABLE "public"."production_batches" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "public"."production_materials" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "public"."production_outputs" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "public"."production_losses" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint

CREATE POLICY "production_batches_select" ON "public"."production_batches" FOR SELECT TO authenticated
  USING ("public"."has_business_role"("business_id", ARRAY['partner', 'manager']::"public"."member_role"[]));--> statement-breakpoint
CREATE POLICY "production_materials_select" ON "public"."production_materials" FOR SELECT TO authenticated
  USING ("public"."has_business_role"("business_id", ARRAY['partner', 'manager']::"public"."member_role"[]));--> statement-breakpoint
CREATE POLICY "production_outputs_select" ON "public"."production_outputs" FOR SELECT TO authenticated
  USING ("public"."has_business_role"("business_id", ARRAY['partner', 'manager']::"public"."member_role"[]));--> statement-breakpoint
CREATE POLICY "production_losses_select" ON "public"."production_losses" FOR SELECT TO authenticated
  USING ("public"."has_business_role"("business_id", ARRAY['partner', 'manager']::"public"."member_role"[]));
