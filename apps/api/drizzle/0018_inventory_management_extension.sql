ALTER TABLE "public"."inventory_items"
  ADD COLUMN IF NOT EXISTS "description" text;--> statement-breakpoint

ALTER TABLE "public"."inventory_stock_movements"
  ADD COLUMN IF NOT EXISTS "movement_type" text DEFAULT 'goods_receipt' NOT NULL,
  ADD COLUMN IF NOT EXISTS "reason" text,
  ADD COLUMN IF NOT EXISTS "reference" text,
  ADD COLUMN IF NOT EXISTS "unit_cost" numeric(18, 2),
  ADD COLUMN IF NOT EXISTS "total_cost" numeric(18, 2),
  ADD COLUMN IF NOT EXISTS "balance_before" numeric(14, 3),
  ADD COLUMN IF NOT EXISTS "balance_after" numeric(14, 3),
  ADD COLUMN IF NOT EXISTS "journal_entry_id" uuid,
  ADD COLUMN IF NOT EXISTS "request_hash" text;--> statement-breakpoint

ALTER TABLE "public"."inventory_stock_movements"
  DROP CONSTRAINT IF EXISTS "inventory_stock_movements_source_check",
  DROP CONSTRAINT IF EXISTS "inventory_stock_movements_quantity_check";--> statement-breakpoint

ALTER TABLE "public"."inventory_stock_movements"
  ADD CONSTRAINT "inventory_stock_movements_source_check"
  CHECK (
    "source_type" IN (
      'supplier_goods_receipt',
      'opening_stock',
      'stock_adjustment',
      'stock_consumption',
      'stock_movement_reversal'
    )
  ),
  ADD CONSTRAINT "inventory_stock_movements_movement_type_check"
  CHECK (
    "movement_type" IN (
      'goods_receipt',
      'opening_stock',
      'adjustment_increase',
      'adjustment_decrease',
      'consumption',
      'reversal'
    )
  ),
  ADD CONSTRAINT "inventory_stock_movements_quantity_check"
  CHECK (
    "quantity_delta" <> 0
    AND length(btrim("unit")) > 0
    AND ("balance_after" IS NULL OR "balance_after" >= 0)
    AND ("unit_cost" IS NULL OR "unit_cost" >= 0)
    AND ("total_cost" IS NULL OR "total_cost" >= 0)
  );--> statement-breakpoint

CREATE UNIQUE INDEX IF NOT EXISTS "inventory_stock_movements_opening_unique_idx"
  ON "public"."inventory_stock_movements" USING btree ("business_id", "inventory_item_id")
  WHERE ("source_type" = 'opening_stock');--> statement-breakpoint

ALTER TABLE "public"."inventory_stock_movements"
  ADD CONSTRAINT "inventory_stock_movements_journal_business_fk"
  FOREIGN KEY ("journal_entry_id", "business_id")
  REFERENCES "public"."journal_entries"("id", "business_id")
  ON DELETE RESTRICT ON UPDATE NO ACTION;--> statement-breakpoint

CREATE OR REPLACE FUNCTION public.inventory_stock_movements_insert_guard()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public, pg_temp
AS $$
DECLARE
  item_record public.inventory_items%ROWTYPE;
BEGIN
  SELECT *
    INTO item_record
    FROM public.inventory_items AS item
   WHERE item.id = NEW.inventory_item_id
     AND item.business_id = NEW.business_id
   FOR UPDATE;

  IF item_record.id IS NULL THEN
    RAISE EXCEPTION 'Inventory item does not belong to this business';
  END IF;

  IF NOT item_record.is_active THEN
    RAISE EXCEPTION 'Inactive inventory items cannot receive new stock movements';
  END IF;

  IF NEW.unit <> item_record.base_unit THEN
    RAISE EXCEPTION 'Stock movement unit must match the inventory item base unit';
  END IF;

  IF NEW.source_type = 'supplier_goods_receipt' THEN
    IF NEW.movement_type <> 'goods_receipt' OR NEW.quantity_delta <= 0 THEN
      RAISE EXCEPTION 'Goods receipt stock movement must have positive quantity';
    END IF;
    IF NOT EXISTS (
      SELECT 1
        FROM public.supplier_goods_receipt_items AS item
       WHERE item.id = NEW.source_id
         AND item.business_id = NEW.business_id
         AND item.inventory_item_id = NEW.inventory_item_id
         AND item.quantity_received = NEW.quantity_delta
         AND item.unit = NEW.unit
    ) THEN
      RAISE EXCEPTION 'Stock receipt movement must match an immutable goods receipt line';
    END IF;
    RETURN NEW;
  END IF;

  IF NEW.source_type = 'opening_stock' THEN
    IF NEW.movement_type <> 'opening_stock' OR NEW.quantity_delta <= 0 THEN
      RAISE EXCEPTION 'Opening stock must have a positive quantity';
    END IF;
  ELSIF NEW.source_type = 'stock_adjustment' THEN
    IF NEW.movement_type = 'adjustment_increase' AND NEW.quantity_delta <= 0 THEN
      RAISE EXCEPTION 'Adjustment increase must have positive quantity';
    ELSIF NEW.movement_type = 'adjustment_decrease' AND NEW.quantity_delta >= 0 THEN
      RAISE EXCEPTION 'Adjustment decrease must have negative quantity delta';
    ELSIF NEW.movement_type NOT IN ('adjustment_increase', 'adjustment_decrease') THEN
      RAISE EXCEPTION 'Invalid movement type for stock adjustment';
    END IF;
  ELSIF NEW.source_type = 'stock_consumption' THEN
    IF NEW.movement_type <> 'consumption' OR NEW.quantity_delta >= 0 THEN
      RAISE EXCEPTION 'Stock consumption must have negative quantity delta';
    END IF;
  END IF;

  IF NEW.balance_after IS NOT NULL AND NEW.balance_after < 0 THEN
    RAISE EXCEPTION 'Insufficient inventory stock: balance cannot be negative';
  END IF;

  RETURN NEW;
END;
$$;
