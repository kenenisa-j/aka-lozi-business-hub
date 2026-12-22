-- Receipt photos attached to expenses. New table only; no existing table is changed.
CREATE TABLE IF NOT EXISTS "public"."expense_attachments" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "business_id" uuid NOT NULL,
  "expense_id" uuid NOT NULL,
  "client_upload_id" uuid NOT NULL,
  "file_name" text NOT NULL,
  "content_type" text NOT NULL,
  "file_size_bytes" integer NOT NULL,
  "sha256" text NOT NULL,
  "data" bytea NOT NULL,
  "uploaded_by_user_id" uuid NOT NULL,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  CONSTRAINT "expense_attachments_content_type_check"
    CHECK ("content_type" IN ('image/jpeg', 'image/png', 'image/webp')),
  CONSTRAINT "expense_attachments_size_check"
    CHECK ("file_size_bytes" > 0 AND "file_size_bytes" <= 1310720 AND octet_length("data") = "file_size_bytes"),
  CONSTRAINT "expense_attachments_sha256_check"
    CHECK ("sha256" ~ '^[0-9a-f]{64}$'),
  CONSTRAINT "expense_attachments_file_name_check"
    CHECK (length(btrim("file_name")) BETWEEN 1 AND 200)
);--> statement-breakpoint

ALTER TABLE "public"."expense_attachments"
  ADD CONSTRAINT "expense_attachments_business_id_businesses_id_fk"
  FOREIGN KEY ("business_id") REFERENCES "public"."businesses"("id")
  ON DELETE RESTRICT ON UPDATE NO ACTION;--> statement-breakpoint

ALTER TABLE "public"."expense_attachments"
  ADD CONSTRAINT "expense_attachments_expense_business_fk"
  FOREIGN KEY ("expense_id", "business_id") REFERENCES "public"."expenses"("id", "business_id")
  ON DELETE RESTRICT ON UPDATE NO ACTION;--> statement-breakpoint

CREATE UNIQUE INDEX IF NOT EXISTS "expense_attachments_business_client_upload_idx"
  ON "public"."expense_attachments" USING btree ("business_id", "client_upload_id");--> statement-breakpoint

CREATE INDEX IF NOT EXISTS "expense_attachments_expense_idx"
  ON "public"."expense_attachments" USING btree ("business_id", "expense_id");--> statement-breakpoint

-- Same visibility as the parent expense (finance roles, or the expense creator).
ALTER TABLE "public"."expense_attachments" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint

CREATE POLICY "expense_attachments_select_authorized"
  ON "public"."expense_attachments"
  FOR SELECT
  TO authenticated
  USING (
    "public"."has_business_role"(
      "business_id",
      ARRAY['partner', 'manager', 'accountant']::"public"."member_role"[]
    )
    OR EXISTS (
      SELECT 1 FROM "public"."expenses" e
      WHERE e."id" = "expense_id"
        AND e."business_id" = "expense_attachments"."business_id"
        AND e."created_by_user_id" = auth.uid()
        AND "public"."is_active_business_member"(e."business_id")
    )
  );
