-- 0026_stock_requests.sql  (Module 4: Stock Request Management)
-- ADDITIVE ONLY. No table is dropped, truncated or recreated, no row is deleted.
-- Two stock-movement CHECK constraints are replaced by wider ones (existing rows still satisfy them),
-- and one nullable column is added to notifications.

-- 1. Permissions. Sales operators get none: they are handled by role in the backend.
INSERT INTO "public"."role_permissions" ("role", "permission_key")
VALUES
  ('partner', 'stock_requests.view'),
  ('partner', 'stock_requests.decide'),
  ('partner', 'stock_requests.fulfill'),
  ('manager', 'stock_requests.view')
ON CONFLICT ("role", "permission_key") DO NOTHING;--> statement-breakpoint

-- 2. Stock movements: stock issued to a sales operator (always a decrease).
ALTER TABLE "public"."inventory_stock_movements"
  DROP CONSTRAINT IF EXISTS "inventory_stock_movements_source_check",
  DROP CONSTRAINT IF EXISTS "inventory_stock_movements_movement_type_check";--> statement-breakpoint

ALTER TABLE "public"."inventory_stock_movements"
  ADD CONSTRAINT "inventory_stock_movements_source_check"
  CHECK ("source_type" IN (
    'supplier_goods_receipt', 'opening_stock', 'stock_adjustment',
    'stock_consumption', 'stock_movement_reversal',
    'sale', 'sale_void',
    'production_consumption', 'production_output', 'production_loss', 'production_reversal',
    'stock_issue'
  )),
  ADD CONSTRAINT "inventory_stock_movements_movement_type_check"
  CHECK ("movement_type" IN (
    'goods_receipt', 'opening_stock', 'adjustment_increase', 'adjustment_decrease',
    'consumption', 'reversal',
    'sale', 'sale_void',
    'production_consumption', 'production_output', 'production_loss', 'production_reversal',
    'stock_issue'
  )),
  ADD CONSTRAINT "inventory_stock_movements_issue_direction_check"
  CHECK ("source_type" <> 'stock_issue' OR ("movement_type" = 'stock_issue' AND "quantity_delta" < 0));--> statement-breakpoint

-- 3. Notifications: a retry must never notify the same person twice about the same event.
ALTER TABLE "public"."notifications" ADD COLUMN IF NOT EXISTS "dedupe_key" text;--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "notifications_dedupe_idx"
  ON "public"."notifications" ("recipient_user_id", "dedupe_key") WHERE "dedupe_key" IS NOT NULL;--> statement-breakpoint

-- 4. Stock requests
CREATE TABLE "public"."stock_requests" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "business_id" uuid NOT NULL REFERENCES "public"."businesses"("id") ON DELETE RESTRICT,
  "request_number" bigint GENERATED ALWAYS AS IDENTITY NOT NULL,
  "client_request_id" uuid NOT NULL,               -- made on the phone; the duplicate guard
  "content_hash" text NOT NULL,
  "requester_user_id" uuid NOT NULL,
  "requester_name" text NOT NULL,                  -- name when the request was made
  "request_date" date NOT NULL,
  "priority" text DEFAULT 'normal' NOT NULL,
  "reason" text NOT NULL,
  "notes" text,
  "status" text DEFAULT 'draft' NOT NULL,
  "submitted_at" timestamp with time zone,
  "decided_by_user_id" uuid,
  "decided_by_name" text,
  "decided_at" timestamp with time zone,
  "decision_comment" text,
  "cancelled_by_user_id" uuid,
  "cancelled_at" timestamp with time zone,
  "cancel_reason" text,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL,
  CONSTRAINT "stock_requests_status_check" CHECK ("status" IN
    ('draft', 'pending', 'approved', 'partially_approved', 'rejected', 'partially_fulfilled', 'fulfilled', 'cancelled')),
  CONSTRAINT "stock_requests_priority_check" CHECK ("priority" IN ('normal', 'urgent')),
  CONSTRAINT "stock_requests_reason_check" CHECK (length(btrim("reason")) BETWEEN 3 AND 500),
  CONSTRAINT "stock_requests_notes_check" CHECK ("notes" IS NULL OR length("notes") <= 1000),
  CONSTRAINT "stock_requests_submitted_check" CHECK ("status" = 'draft' OR "submitted_at" IS NOT NULL),
  CONSTRAINT "stock_requests_decision_check" CHECK (
    "status" IN ('draft', 'pending', 'cancelled')
    OR ("decided_by_user_id" IS NOT NULL AND "decided_at" IS NOT NULL)
  ),
  CONSTRAINT "stock_requests_reject_comment_check" CHECK (
    "status" <> 'rejected' OR length(btrim(coalesce("decision_comment", ''))) >= 3
  ),
  CONSTRAINT "stock_requests_cancel_check" CHECK (
    "status" <> 'cancelled'
    OR ("cancelled_at" IS NOT NULL AND "cancelled_by_user_id" IS NOT NULL AND length(btrim(coalesce("cancel_reason", ''))) >= 3)
  )
);--> statement-breakpoint
CREATE UNIQUE INDEX "stock_requests_client_idx" ON "public"."stock_requests" ("business_id", "client_request_id");--> statement-breakpoint
CREATE UNIQUE INDEX "stock_requests_id_business_idx" ON "public"."stock_requests" ("id", "business_id");--> statement-breakpoint
CREATE INDEX "stock_requests_status_idx" ON "public"."stock_requests" ("business_id", "status", "created_at" DESC);--> statement-breakpoint
CREATE INDEX "stock_requests_requester_idx" ON "public"."stock_requests" ("business_id", "requester_user_id", "created_at" DESC);--> statement-breakpoint

-- 5. Requested items
CREATE TABLE "public"."stock_request_items" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "business_id" uuid NOT NULL REFERENCES "public"."businesses"("id") ON DELETE RESTRICT,
  "request_id" uuid NOT NULL REFERENCES "public"."stock_requests"("id") ON DELETE RESTRICT,
  "inventory_item_id" uuid NOT NULL REFERENCES "public"."inventory_items"("id") ON DELETE RESTRICT,
  "item_name" text NOT NULL,                       -- as it was when requested
  "category" text NOT NULL,
  "unit" text NOT NULL,
  "requested_quantity" numeric(18, 3) NOT NULL,
  "approved_quantity" numeric(18, 3),              -- set once, by the decision
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  CONSTRAINT "stock_request_items_requested_check" CHECK ("requested_quantity" > 0),
  CONSTRAINT "stock_request_items_approved_check" CHECK ("approved_quantity" IS NULL OR ("approved_quantity" >= 0 AND "approved_quantity" <= "requested_quantity"))
);--> statement-breakpoint
CREATE UNIQUE INDEX "stock_request_items_once_idx" ON "public"."stock_request_items" ("request_id", "inventory_item_id");--> statement-breakpoint
CREATE INDEX "stock_request_items_item_idx" ON "public"."stock_request_items" ("business_id", "inventory_item_id");--> statement-breakpoint

-- 6. Decisions (one per request, never edited)
CREATE TABLE "public"."stock_request_decisions" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "business_id" uuid NOT NULL REFERENCES "public"."businesses"("id") ON DELETE RESTRICT,
  "request_id" uuid NOT NULL REFERENCES "public"."stock_requests"("id") ON DELETE RESTRICT,
  "decision" text NOT NULL,
  "decided_by_user_id" uuid NOT NULL,
  "decided_by_name" text NOT NULL,
  "decided_at" timestamp with time zone DEFAULT now() NOT NULL,
  "comment" text,
  "lines" jsonb NOT NULL,                          -- item, requested, approved, not approved
  CONSTRAINT "stock_request_decisions_decision_check" CHECK ("decision" IN ('approved', 'partially_approved', 'rejected')),
  CONSTRAINT "stock_request_decisions_comment_check" CHECK (
    "decision" = 'approved' OR length(btrim(coalesce("comment", ''))) >= 3
  )
);--> statement-breakpoint
CREATE UNIQUE INDEX "stock_request_decisions_once_idx" ON "public"."stock_request_decisions" ("request_id");--> statement-breakpoint

-- 7. Fulfillments (actual issues of stock) and their lines
CREATE TABLE "public"."stock_request_fulfillments" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "business_id" uuid NOT NULL REFERENCES "public"."businesses"("id") ON DELETE RESTRICT,
  "request_id" uuid NOT NULL REFERENCES "public"."stock_requests"("id") ON DELETE RESTRICT,
  "fulfillment_number" integer NOT NULL,           -- 1, 2, 3 ... within the request
  "client_fulfillment_id" uuid NOT NULL,           -- duplicate guard
  "content_hash" text NOT NULL,
  "fulfilled_on" date NOT NULL,
  "issued_by_user_id" uuid NOT NULL,
  "issued_by_name" text NOT NULL,
  "received_by_name" text NOT NULL,
  "notes" text,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "confirmed_by_user_id" uuid,
  "confirmed_at" timestamp with time zone,
  "confirmation_note" text,
  CONSTRAINT "stock_request_fulfillments_confirm_check" CHECK (
    ("confirmed_at" IS NULL AND "confirmed_by_user_id" IS NULL) OR ("confirmed_at" IS NOT NULL AND "confirmed_by_user_id" IS NOT NULL)
  )
);--> statement-breakpoint
CREATE UNIQUE INDEX "stock_request_fulfillments_client_idx" ON "public"."stock_request_fulfillments" ("business_id", "client_fulfillment_id");--> statement-breakpoint
CREATE UNIQUE INDEX "stock_request_fulfillments_number_idx" ON "public"."stock_request_fulfillments" ("request_id", "fulfillment_number");--> statement-breakpoint

CREATE TABLE "public"."stock_request_fulfillment_items" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "business_id" uuid NOT NULL REFERENCES "public"."businesses"("id") ON DELETE RESTRICT,
  "fulfillment_id" uuid NOT NULL REFERENCES "public"."stock_request_fulfillments"("id") ON DELETE RESTRICT,
  "request_item_id" uuid NOT NULL REFERENCES "public"."stock_request_items"("id") ON DELETE RESTRICT,
  "inventory_item_id" uuid NOT NULL REFERENCES "public"."inventory_items"("id") ON DELETE RESTRICT,
  "quantity" numeric(18, 3) NOT NULL,
  "unit" text NOT NULL,
  "movement_id" uuid NOT NULL REFERENCES "public"."inventory_stock_movements"("id") ON DELETE RESTRICT,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  CONSTRAINT "stock_request_fulfillment_items_quantity_check" CHECK ("quantity" > 0)
);--> statement-breakpoint
CREATE UNIQUE INDEX "stock_request_fulfillment_items_once_idx" ON "public"."stock_request_fulfillment_items" ("fulfillment_id", "request_item_id");--> statement-breakpoint
CREATE UNIQUE INDEX "stock_request_fulfillment_items_movement_idx" ON "public"."stock_request_fulfillment_items" ("movement_id");--> statement-breakpoint
CREATE INDEX "stock_request_fulfillment_items_request_item_idx" ON "public"."stock_request_fulfillment_items" ("request_item_id");--> statement-breakpoint

-- 8. Protection. Decisions, issues and request content cannot be edited or deleted.
CREATE OR REPLACE FUNCTION "public"."stock_requests_protect"()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public, pg_temp
AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'Stock requests cannot be deleted';
  END IF;
  IF NEW."id" <> OLD."id" OR NEW."business_id" <> OLD."business_id"
     OR NEW."client_request_id" <> OLD."client_request_id"
     OR NEW."requester_user_id" <> OLD."requester_user_id"
     OR NEW."request_number" <> OLD."request_number" THEN
    RAISE EXCEPTION 'A stock request''s identity cannot be changed';
  END IF;
  IF OLD."status" <> 'draft' AND (
       NEW."reason" <> OLD."reason" OR NEW."request_date" <> OLD."request_date"
       OR NEW."priority" <> OLD."priority" OR NEW."notes" IS DISTINCT FROM OLD."notes"
       OR NEW."content_hash" <> OLD."content_hash") THEN
    RAISE EXCEPTION 'A submitted stock request cannot be edited';
  END IF;
  IF OLD."status" IN ('rejected', 'fulfilled', 'cancelled') AND NEW."status" <> OLD."status" THEN
    RAISE EXCEPTION 'A % stock request cannot change status', OLD."status";
  END IF;
  IF NEW."status" <> OLD."status" AND NOT (
       (OLD."status" = 'draft' AND NEW."status" IN ('pending', 'cancelled'))
    OR (OLD."status" = 'pending' AND NEW."status" IN ('approved', 'partially_approved', 'rejected', 'cancelled'))
    OR (OLD."status" IN ('approved', 'partially_approved') AND NEW."status" IN ('partially_fulfilled', 'fulfilled', 'cancelled'))
    OR (OLD."status" = 'partially_fulfilled' AND NEW."status" = 'fulfilled')
  ) THEN
    RAISE EXCEPTION 'A stock request cannot go from % to %', OLD."status", NEW."status";
  END IF;
  IF OLD."decided_at" IS NOT NULL AND (
       NEW."decided_at" IS DISTINCT FROM OLD."decided_at"
       OR NEW."decided_by_user_id" IS DISTINCT FROM OLD."decided_by_user_id"
       OR NEW."decision_comment" IS DISTINCT FROM OLD."decision_comment") THEN
    RAISE EXCEPTION 'A decision cannot be changed';
  END IF;
  IF OLD."cancelled_at" IS NOT NULL AND NEW."cancelled_at" IS DISTINCT FROM OLD."cancelled_at" THEN
    RAISE EXCEPTION 'A cancellation cannot be changed';
  END IF;
  RETURN NEW;
END;
$$;--> statement-breakpoint
CREATE TRIGGER "stock_requests_protect" BEFORE UPDATE OR DELETE ON "public"."stock_requests"
  FOR EACH ROW EXECUTE FUNCTION "public"."stock_requests_protect"();--> statement-breakpoint

CREATE OR REPLACE FUNCTION "public"."stock_request_items_protect"()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public, pg_temp
AS $$
DECLARE parent_status text;
BEGIN
  IF TG_OP = 'INSERT' THEN
    SELECT "status" INTO parent_status FROM "public"."stock_requests" WHERE "id" = NEW."request_id";
    IF parent_status IS DISTINCT FROM 'draft' THEN
      RAISE EXCEPTION 'Items can only be added to a draft request';
    END IF;
    RETURN NEW;
  END IF;
  SELECT "status" INTO parent_status FROM "public"."stock_requests" WHERE "id" = OLD."request_id";
  IF TG_OP = 'DELETE' THEN
    IF parent_status <> 'draft' THEN RAISE EXCEPTION 'Items of a submitted request cannot be removed'; END IF;
    RETURN OLD;
  END IF;
  IF parent_status = 'draft' THEN RETURN NEW; END IF;
  -- after submission only the approved quantity may be set, once, while the request is pending
  IF NEW."request_id" <> OLD."request_id" OR NEW."inventory_item_id" <> OLD."inventory_item_id"
     OR NEW."requested_quantity" <> OLD."requested_quantity" OR NEW."unit" <> OLD."unit"
     OR NEW."item_name" <> OLD."item_name" THEN
    RAISE EXCEPTION 'A requested item cannot be changed';
  END IF;
  IF NEW."approved_quantity" IS DISTINCT FROM OLD."approved_quantity" THEN
    IF OLD."approved_quantity" IS NOT NULL OR parent_status <> 'pending' THEN
      RAISE EXCEPTION 'The approved quantity is already decided';
    END IF;
  END IF;
  RETURN NEW;
END;
$$;--> statement-breakpoint
CREATE TRIGGER "stock_request_items_protect" BEFORE INSERT OR UPDATE OR DELETE ON "public"."stock_request_items"
  FOR EACH ROW EXECUTE FUNCTION "public"."stock_request_items_protect"();--> statement-breakpoint

CREATE OR REPLACE FUNCTION "public"."stock_request_append_only"()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public, pg_temp
AS $$
BEGIN
  RAISE EXCEPTION '% records cannot be changed or deleted', TG_TABLE_NAME;
END;
$$;--> statement-breakpoint
CREATE TRIGGER "stock_request_decisions_append_only" BEFORE UPDATE OR DELETE ON "public"."stock_request_decisions"
  FOR EACH ROW EXECUTE FUNCTION "public"."stock_request_append_only"();--> statement-breakpoint
CREATE TRIGGER "stock_request_fulfillment_items_append_only" BEFORE UPDATE OR DELETE ON "public"."stock_request_fulfillment_items"
  FOR EACH ROW EXECUTE FUNCTION "public"."stock_request_append_only"();--> statement-breakpoint

-- A fulfillment can never be edited or deleted. Only the recipient's confirmation may be filled in, once.
CREATE OR REPLACE FUNCTION "public"."stock_request_fulfillments_protect"()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public, pg_temp
AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN RAISE EXCEPTION 'A fulfillment cannot be deleted'; END IF;
  IF OLD."confirmed_at" IS NOT NULL
     AND (NEW."confirmed_at" IS DISTINCT FROM OLD."confirmed_at"
          OR NEW."confirmed_by_user_id" IS DISTINCT FROM OLD."confirmed_by_user_id"
          OR NEW."confirmation_note" IS DISTINCT FROM OLD."confirmation_note") THEN
    RAISE EXCEPTION 'A confirmation cannot be changed';
  END IF;
  IF NEW."id" <> OLD."id" OR NEW."request_id" <> OLD."request_id" OR NEW."business_id" <> OLD."business_id"
     OR NEW."client_fulfillment_id" <> OLD."client_fulfillment_id" OR NEW."content_hash" <> OLD."content_hash"
     OR NEW."fulfilled_on" <> OLD."fulfilled_on" OR NEW."issued_by_user_id" <> OLD."issued_by_user_id"
     OR NEW."received_by_name" <> OLD."received_by_name" OR NEW."notes" IS DISTINCT FROM OLD."notes"
     OR NEW."fulfillment_number" <> OLD."fulfillment_number" THEN
    RAISE EXCEPTION 'A fulfillment cannot be edited';
  END IF;
  RETURN NEW;
END;
$$;--> statement-breakpoint
CREATE TRIGGER "stock_request_fulfillments_protect" BEFORE UPDATE OR DELETE ON "public"."stock_request_fulfillments"
  FOR EACH ROW EXECUTE FUNCTION "public"."stock_request_fulfillments_protect"();--> statement-breakpoint

-- Last line of defence: stock can never be issued beyond the approved quantity,
-- and only for a decided request that is still open.
CREATE OR REPLACE FUNCTION "public"."stock_request_fulfillment_items_limit"()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public, pg_temp
AS $$
DECLARE approved numeric; already numeric; req_status text;
BEGIN
  SELECT i."approved_quantity", r."status" INTO approved, req_status
    FROM "public"."stock_request_items" i
    JOIN "public"."stock_requests" r ON r."id" = i."request_id"
   WHERE i."id" = NEW."request_item_id"
   FOR UPDATE OF i;
  IF req_status IS NULL OR req_status NOT IN ('approved', 'partially_approved', 'partially_fulfilled') THEN
    RAISE EXCEPTION 'Stock can only be issued for an approved request';
  END IF;
  SELECT COALESCE(SUM("quantity"), 0) INTO already
    FROM "public"."stock_request_fulfillment_items" WHERE "request_item_id" = NEW."request_item_id";
  IF approved IS NULL OR already + NEW."quantity" > approved THEN
    RAISE EXCEPTION 'More than the approved quantity cannot be issued';
  END IF;
  RETURN NEW;
END;
$$;--> statement-breakpoint
CREATE TRIGGER "stock_request_fulfillment_items_limit" BEFORE INSERT ON "public"."stock_request_fulfillment_items"
  FOR EACH ROW EXECUTE FUNCTION "public"."stock_request_fulfillment_items_limit"();--> statement-breakpoint

-- 9. Row level security. Founders and managers read everything in their business;
--    an operator reads only their own requests. All writes go through the backend.
ALTER TABLE "public"."stock_requests" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "public"."stock_request_items" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "public"."stock_request_decisions" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "public"."stock_request_fulfillments" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "public"."stock_request_fulfillment_items" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint

CREATE POLICY "stock_requests_select" ON "public"."stock_requests" FOR SELECT TO authenticated
  USING (
    "public"."has_business_role"("business_id", ARRAY['partner', 'manager']::"public"."member_role"[])
    OR ("requester_user_id" = auth.uid() AND "public"."is_active_business_member_any_role"("business_id"))
  );--> statement-breakpoint

CREATE POLICY "stock_request_items_select" ON "public"."stock_request_items" FOR SELECT TO authenticated
  USING (EXISTS (
    SELECT 1 FROM "public"."stock_requests" r
     WHERE r."id" = "stock_request_items"."request_id"
       AND ("public"."has_business_role"(r."business_id", ARRAY['partner', 'manager']::"public"."member_role"[])
            OR (r."requester_user_id" = auth.uid() AND "public"."is_active_business_member_any_role"(r."business_id")))
  ));--> statement-breakpoint

CREATE POLICY "stock_request_decisions_select" ON "public"."stock_request_decisions" FOR SELECT TO authenticated
  USING (EXISTS (
    SELECT 1 FROM "public"."stock_requests" r
     WHERE r."id" = "stock_request_decisions"."request_id"
       AND ("public"."has_business_role"(r."business_id", ARRAY['partner', 'manager']::"public"."member_role"[])
            OR (r."requester_user_id" = auth.uid() AND "public"."is_active_business_member_any_role"(r."business_id")))
  ));--> statement-breakpoint

CREATE POLICY "stock_request_fulfillments_select" ON "public"."stock_request_fulfillments" FOR SELECT TO authenticated
  USING (EXISTS (
    SELECT 1 FROM "public"."stock_requests" r
     WHERE r."id" = "stock_request_fulfillments"."request_id"
       AND ("public"."has_business_role"(r."business_id", ARRAY['partner', 'manager']::"public"."member_role"[])
            OR (r."requester_user_id" = auth.uid() AND "public"."is_active_business_member_any_role"(r."business_id")))
  ));--> statement-breakpoint

CREATE POLICY "stock_request_fulfillment_items_select" ON "public"."stock_request_fulfillment_items" FOR SELECT TO authenticated
  USING (EXISTS (
    SELECT 1 FROM "public"."stock_request_fulfillments" f
      JOIN "public"."stock_requests" r ON r."id" = f."request_id"
     WHERE f."id" = "stock_request_fulfillment_items"."fulfillment_id"
       AND ("public"."has_business_role"(r."business_id", ARRAY['partner', 'manager']::"public"."member_role"[])
            OR (r."requester_user_id" = auth.uid() AND "public"."is_active_business_member_any_role"(r."business_id")))
  ));
