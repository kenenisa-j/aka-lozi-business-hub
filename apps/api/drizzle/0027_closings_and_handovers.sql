-- 0027_closings_and_handovers.sql  (Modules 5 and 6: Daily Sales Closing, Cash Handover)
-- ADDITIVE ONLY. No table is dropped, truncated or recreated, no row is deleted or changed.

-- 1. Permissions
INSERT INTO "public"."role_permissions" ("role", "permission_key")
VALUES
  ('sales_operator', 'closing.manage_own'),
  ('sales_operator', 'handover.manage_own'),
  ('sales_operator', 'reports.view_own'),
  ('partner', 'closing.review'),
  ('partner', 'closing.adjust'),
  ('partner', 'handover.view'),
  ('partner', 'handover.confirm'),
  ('partner', 'reports.view'),
  ('manager', 'reports.view')
ON CONFLICT ("role", "permission_key") DO NOTHING;--> statement-breakpoint

-- 2. Daily closings: one per operator per business date
CREATE TABLE "public"."daily_closings" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "business_id" uuid NOT NULL REFERENCES "public"."businesses"("id") ON DELETE RESTRICT,
  "closing_number" bigint GENERATED ALWAYS AS IDENTITY NOT NULL,
  "client_closing_id" uuid NOT NULL,
  "operator_user_id" uuid NOT NULL,
  "operator_name" text NOT NULL,
  "business_date" date NOT NULL,                       -- Africa/Addis_Ababa date
  "status" text DEFAULT 'draft' NOT NULL,
  "version" integer DEFAULT 0 NOT NULL,                -- how many times it was submitted
  "sales_count" integer,
  "total_sales" numeric(18, 2),
  "cash_sales" numeric(18, 2),
  "transfer_sales" numeric(18, 2),
  "mobile_sales" numeric(18, 2),
  "voided_count" integer,
  "voided_total" numeric(18, 2),
  "expected_cash" numeric(18, 2),                      -- eligible cash sales; opening cash is not tracked
  "counted_cash" numeric(18, 2),
  "cash_difference" numeric(18, 2),                    -- counted - expected
  "explanation" text,
  "notes" text,
  "submitted_at" timestamp with time zone,
  "reviewed_by_user_id" uuid,
  "reviewed_by_name" text,
  "reviewed_at" timestamp with time zone,
  "review_comment" text,
  "flagged" boolean DEFAULT false NOT NULL,
  "adjustment_amount" numeric(18, 2),                  -- signed: negative = shortage written off
  "adjustment_journal_entry_id" uuid,
  "adjusted_by_user_id" uuid,
  "adjusted_at" timestamp with time zone,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL,
  CONSTRAINT "daily_closings_status_check" CHECK ("status" IN
    ('draft', 'submitted', 'under_review', 'accepted', 'needs_correction', 'reopened')),
  CONSTRAINT "daily_closings_counted_check" CHECK ("counted_cash" IS NULL OR "counted_cash" >= 0),
  CONSTRAINT "daily_closings_difference_check" CHECK (
    "cash_difference" IS NULL OR "counted_cash" IS NULL OR "expected_cash" IS NULL
    OR "cash_difference" = "counted_cash" - "expected_cash"),
  CONSTRAINT "daily_closings_explain_check" CHECK (
    "status" = 'draft' OR "cash_difference" = 0 OR length(btrim(coalesce("explanation", ''))) >= 3),
  CONSTRAINT "daily_closings_submitted_check" CHECK (
    "status" = 'draft' OR ("submitted_at" IS NOT NULL AND "counted_cash" IS NOT NULL AND "expected_cash" IS NOT NULL AND "version" >= 1)),
  CONSTRAINT "daily_closings_adjust_check" CHECK (
    ("adjustment_amount" IS NULL AND "adjustment_journal_entry_id" IS NULL)
    OR ("adjustment_amount" IS NOT NULL AND "adjustment_journal_entry_id" IS NOT NULL AND "adjusted_at" IS NOT NULL))
);--> statement-breakpoint
CREATE UNIQUE INDEX "daily_closings_operator_date_idx" ON "public"."daily_closings" ("business_id", "operator_user_id", "business_date");--> statement-breakpoint
CREATE UNIQUE INDEX "daily_closings_client_idx" ON "public"."daily_closings" ("business_id", "client_closing_id");--> statement-breakpoint
CREATE UNIQUE INDEX "daily_closings_adjust_entry_idx" ON "public"."daily_closings" ("adjustment_journal_entry_id") WHERE "adjustment_journal_entry_id" IS NOT NULL;--> statement-breakpoint
CREATE INDEX "daily_closings_status_idx" ON "public"."daily_closings" ("business_id", "status", "business_date" DESC);--> statement-breakpoint

-- The sales each submission covered, and the figures as submitted (append only)
CREATE TABLE "public"."daily_closing_sales" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "business_id" uuid NOT NULL REFERENCES "public"."businesses"("id") ON DELETE RESTRICT,
  "closing_id" uuid NOT NULL REFERENCES "public"."daily_closings"("id") ON DELETE RESTRICT,
  "version" integer NOT NULL,
  "sale_id" uuid NOT NULL REFERENCES "public"."sales"("id") ON DELETE RESTRICT,
  "sale_number" bigint NOT NULL,
  "payment_method" text NOT NULL,
  "amount" numeric(18, 2) NOT NULL,
  "sale_status" text NOT NULL,                         -- confirmed or voided, as it was at submission
  "sold_at" timestamp with time zone NOT NULL,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL
);--> statement-breakpoint
CREATE UNIQUE INDEX "daily_closing_sales_once_idx" ON "public"."daily_closing_sales" ("closing_id", "version", "sale_id");--> statement-breakpoint

CREATE TABLE "public"."daily_closing_revisions" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "business_id" uuid NOT NULL REFERENCES "public"."businesses"("id") ON DELETE RESTRICT,
  "closing_id" uuid NOT NULL REFERENCES "public"."daily_closings"("id") ON DELETE RESTRICT,
  "version" integer NOT NULL,
  "snapshot" jsonb NOT NULL,
  "submitted_by_user_id" uuid NOT NULL,
  "submitted_at" timestamp with time zone DEFAULT now() NOT NULL
);--> statement-breakpoint
CREATE UNIQUE INDEX "daily_closing_revisions_once_idx" ON "public"."daily_closing_revisions" ("closing_id", "version");--> statement-breakpoint

-- 3. Cash handovers
CREATE TABLE "public"."cash_handovers" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "business_id" uuid NOT NULL REFERENCES "public"."businesses"("id") ON DELETE RESTRICT,
  "handover_number" bigint GENERATED ALWAYS AS IDENTITY NOT NULL,
  "client_handover_id" uuid NOT NULL,
  "content_hash" text NOT NULL,
  "operator_user_id" uuid NOT NULL,
  "operator_name" text NOT NULL,
  "receiving_founder_id" uuid NOT NULL,
  "receiving_founder_name" text NOT NULL,
  "declared_amount" numeric(18, 2) NOT NULL,
  "handover_at" timestamp with time zone NOT NULL,
  "business_date" date,
  "closing_id" uuid REFERENCES "public"."daily_closings"("id") ON DELETE RESTRICT,
  "notes" text,
  "status" text DEFAULT 'draft' NOT NULL,
  "submitted_at" timestamp with time zone,
  "received_amount" numeric(18, 2),
  "confirmed_by_user_id" uuid,
  "confirmed_at" timestamp with time zone,
  "confirmation_note" text,
  "journal_entry_id" uuid,
  "disputed_at" timestamp with time zone,
  "dispute_reason" text,
  "cancelled_at" timestamp with time zone,
  "cancel_reason" text,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL,
  CONSTRAINT "cash_handovers_status_check" CHECK ("status" IN
    ('draft', 'submitted', 'confirmed', 'partially_confirmed', 'disputed', 'cancelled')),
  CONSTRAINT "cash_handovers_declared_check" CHECK ("declared_amount" > 0),
  CONSTRAINT "cash_handovers_received_check" CHECK ("received_amount" IS NULL OR "received_amount" >= 0),
  CONSTRAINT "cash_handovers_confirmed_check" CHECK (
    "status" NOT IN ('confirmed', 'partially_confirmed')
    OR ("received_amount" IS NOT NULL AND "confirmed_by_user_id" IS NOT NULL AND "confirmed_at" IS NOT NULL
        AND ("received_amount" = 0 OR "journal_entry_id" IS NOT NULL))),
  CONSTRAINT "cash_handovers_no_self_confirm_check" CHECK ("confirmed_by_user_id" IS NULL OR "confirmed_by_user_id" <> "operator_user_id"),
  CONSTRAINT "cash_handovers_partial_check" CHECK (
    "status" <> 'partially_confirmed' OR "received_amount" < "declared_amount"),
  CONSTRAINT "cash_handovers_dispute_check" CHECK (
    "status" <> 'disputed' OR length(btrim(coalesce("dispute_reason", ''))) >= 3),
  CONSTRAINT "cash_handovers_cancel_check" CHECK (
    "status" <> 'cancelled' OR ("cancelled_at" IS NOT NULL AND length(btrim(coalesce("cancel_reason", ''))) >= 3))
);--> statement-breakpoint
CREATE UNIQUE INDEX "cash_handovers_client_idx" ON "public"."cash_handovers" ("business_id", "client_handover_id");--> statement-breakpoint
CREATE UNIQUE INDEX "cash_handovers_journal_idx" ON "public"."cash_handovers" ("journal_entry_id") WHERE "journal_entry_id" IS NOT NULL;--> statement-breakpoint
CREATE INDEX "cash_handovers_operator_idx" ON "public"."cash_handovers" ("business_id", "operator_user_id", "created_at" DESC);--> statement-breakpoint
CREATE INDEX "cash_handovers_status_idx" ON "public"."cash_handovers" ("business_id", "status", "created_at" DESC);--> statement-breakpoint

-- 4. Protection
CREATE OR REPLACE FUNCTION "public"."daily_closings_protect"()
RETURNS trigger LANGUAGE plpgsql SET search_path = public, pg_temp
AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN RAISE EXCEPTION 'Daily closings cannot be deleted'; END IF;
  IF NEW."id" <> OLD."id" OR NEW."business_id" <> OLD."business_id" OR NEW."operator_user_id" <> OLD."operator_user_id"
     OR NEW."business_date" <> OLD."business_date" OR NEW."client_closing_id" <> OLD."client_closing_id"
     OR NEW."closing_number" <> OLD."closing_number" THEN
    RAISE EXCEPTION 'A closing''s identity cannot be changed';
  END IF;
  IF NEW."status" <> OLD."status" AND NOT (
       (OLD."status" = 'draft' AND NEW."status" = 'submitted')
    OR (OLD."status" = 'submitted' AND NEW."status" IN ('under_review', 'accepted', 'needs_correction', 'reopened'))
    OR (OLD."status" = 'under_review' AND NEW."status" IN ('accepted', 'needs_correction', 'reopened'))
    OR (OLD."status" IN ('needs_correction', 'reopened') AND NEW."status" = 'submitted')
    OR (OLD."status" = 'accepted' AND NEW."status" = 'reopened')
  ) THEN
    RAISE EXCEPTION 'A closing cannot go from % to %', OLD."status", NEW."status";
  END IF;
  -- submitted figures can only change by submitting again (an editable state)
  IF OLD."status" IN ('submitted', 'under_review', 'accepted') AND (
       NEW."counted_cash" IS DISTINCT FROM OLD."counted_cash" OR NEW."expected_cash" IS DISTINCT FROM OLD."expected_cash"
       OR NEW."total_sales" IS DISTINCT FROM OLD."total_sales" OR NEW."cash_sales" IS DISTINCT FROM OLD."cash_sales"
       OR NEW."transfer_sales" IS DISTINCT FROM OLD."transfer_sales" OR NEW."mobile_sales" IS DISTINCT FROM OLD."mobile_sales"
       OR NEW."explanation" IS DISTINCT FROM OLD."explanation" OR NEW."notes" IS DISTINCT FROM OLD."notes"
       OR NEW."version" <> OLD."version" OR NEW."sales_count" IS DISTINCT FROM OLD."sales_count"
       OR NEW."voided_total" IS DISTINCT FROM OLD."voided_total") THEN
    RAISE EXCEPTION 'A submitted closing cannot be edited. It has to be reopened first';
  END IF;
  IF OLD."adjustment_journal_entry_id" IS NOT NULL AND (
       NEW."adjustment_journal_entry_id" IS DISTINCT FROM OLD."adjustment_journal_entry_id"
       OR NEW."adjustment_amount" IS DISTINCT FROM OLD."adjustment_amount") THEN
    RAISE EXCEPTION 'An adjustment cannot be changed';
  END IF;
  RETURN NEW;
END;
$$;--> statement-breakpoint
CREATE TRIGGER "daily_closings_protect" BEFORE UPDATE OR DELETE ON "public"."daily_closings"
  FOR EACH ROW EXECUTE FUNCTION "public"."daily_closings_protect"();--> statement-breakpoint

CREATE OR REPLACE FUNCTION "public"."closing_append_only"()
RETURNS trigger LANGUAGE plpgsql SET search_path = public, pg_temp
AS $$
BEGIN
  RAISE EXCEPTION '% records cannot be changed or deleted', TG_TABLE_NAME;
END;
$$;--> statement-breakpoint
CREATE TRIGGER "daily_closing_sales_append_only" BEFORE UPDATE OR DELETE ON "public"."daily_closing_sales"
  FOR EACH ROW EXECUTE FUNCTION "public"."closing_append_only"();--> statement-breakpoint
CREATE TRIGGER "daily_closing_revisions_append_only" BEFORE UPDATE OR DELETE ON "public"."daily_closing_revisions"
  FOR EACH ROW EXECUTE FUNCTION "public"."closing_append_only"();--> statement-breakpoint

CREATE OR REPLACE FUNCTION "public"."cash_handovers_protect"()
RETURNS trigger LANGUAGE plpgsql SET search_path = public, pg_temp
AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN RAISE EXCEPTION 'Cash handovers cannot be deleted'; END IF;
  IF NEW."id" <> OLD."id" OR NEW."business_id" <> OLD."business_id" OR NEW."operator_user_id" <> OLD."operator_user_id"
     OR NEW."client_handover_id" <> OLD."client_handover_id" OR NEW."handover_number" <> OLD."handover_number" THEN
    RAISE EXCEPTION 'A handover''s identity cannot be changed';
  END IF;
  IF OLD."status" <> 'draft' AND (
       NEW."declared_amount" <> OLD."declared_amount" OR NEW."receiving_founder_id" <> OLD."receiving_founder_id"
       OR NEW."handover_at" <> OLD."handover_at" OR NEW."content_hash" <> OLD."content_hash"
       OR NEW."notes" IS DISTINCT FROM OLD."notes") THEN
    RAISE EXCEPTION 'A submitted handover cannot be edited';
  END IF;
  IF OLD."status" IN ('confirmed', 'partially_confirmed', 'cancelled') AND NEW."status" <> OLD."status" THEN
    RAISE EXCEPTION 'A % handover cannot change status', OLD."status";
  END IF;
  IF NEW."status" <> OLD."status" AND NOT (
       (OLD."status" = 'draft' AND NEW."status" IN ('submitted', 'cancelled'))
    OR (OLD."status" = 'submitted' AND NEW."status" IN ('confirmed', 'partially_confirmed', 'disputed', 'cancelled'))
    OR (OLD."status" = 'disputed' AND NEW."status" IN ('confirmed', 'partially_confirmed'))
  ) THEN
    RAISE EXCEPTION 'A handover cannot go from % to %', OLD."status", NEW."status";
  END IF;
  IF OLD."confirmed_at" IS NOT NULL AND (
       NEW."received_amount" IS DISTINCT FROM OLD."received_amount" OR NEW."journal_entry_id" IS DISTINCT FROM OLD."journal_entry_id"
       OR NEW."confirmed_by_user_id" IS DISTINCT FROM OLD."confirmed_by_user_id" OR NEW."confirmed_at" IS DISTINCT FROM OLD."confirmed_at") THEN
    RAISE EXCEPTION 'A confirmation cannot be changed';
  END IF;
  RETURN NEW;
END;
$$;--> statement-breakpoint
CREATE TRIGGER "cash_handovers_protect" BEFORE UPDATE OR DELETE ON "public"."cash_handovers"
  FOR EACH ROW EXECUTE FUNCTION "public"."cash_handovers_protect"();--> statement-breakpoint

-- 5. Row level security: operators read their own; founders read the business. Writes go through the backend.
ALTER TABLE "public"."daily_closings" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "public"."daily_closing_sales" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "public"."daily_closing_revisions" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "public"."cash_handovers" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint

CREATE POLICY "daily_closings_select" ON "public"."daily_closings" FOR SELECT TO authenticated
  USING (
    "public"."has_business_role"("business_id", ARRAY['partner']::"public"."member_role"[])
    OR ("operator_user_id" = auth.uid() AND "public"."is_active_business_member_any_role"("business_id"))
  );--> statement-breakpoint
CREATE POLICY "daily_closing_sales_select" ON "public"."daily_closing_sales" FOR SELECT TO authenticated
  USING (EXISTS (
    SELECT 1 FROM "public"."daily_closings" c
     WHERE c."id" = "daily_closing_sales"."closing_id"
       AND ("public"."has_business_role"(c."business_id", ARRAY['partner']::"public"."member_role"[])
            OR (c."operator_user_id" = auth.uid() AND "public"."is_active_business_member_any_role"(c."business_id")))
  ));--> statement-breakpoint
CREATE POLICY "daily_closing_revisions_select" ON "public"."daily_closing_revisions" FOR SELECT TO authenticated
  USING (EXISTS (
    SELECT 1 FROM "public"."daily_closings" c
     WHERE c."id" = "daily_closing_revisions"."closing_id"
       AND ("public"."has_business_role"(c."business_id", ARRAY['partner']::"public"."member_role"[])
            OR (c."operator_user_id" = auth.uid() AND "public"."is_active_business_member_any_role"(c."business_id")))
  ));--> statement-breakpoint
CREATE POLICY "cash_handovers_select" ON "public"."cash_handovers" FOR SELECT TO authenticated
  USING (
    "public"."has_business_role"("business_id", ARRAY['partner']::"public"."member_role"[])
    OR ("operator_user_id" = auth.uid() AND "public"."is_active_business_member_any_role"("business_id"))
  );
