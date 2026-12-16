CREATE TYPE "public"."ledger_account_type" AS ENUM('asset', 'liability', 'equity', 'income', 'expense');--> statement-breakpoint

CREATE TABLE "chart_of_accounts" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"business_id" uuid NOT NULL,
	"account_code" text NOT NULL,
	"name" text NOT NULL,
	"account_type" "ledger_account_type" NOT NULL,
	"parent_account_id" uuid,
	"system_key" text,
	"is_system_account" boolean DEFAULT false NOT NULL,
	"is_active" boolean DEFAULT true NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "chart_of_accounts_code_nonempty_check" CHECK (length(btrim("chart_of_accounts"."account_code")) > 0),
	CONSTRAINT "chart_of_accounts_name_nonempty_check" CHECK (length(btrim("chart_of_accounts"."name")) > 0),
	CONSTRAINT "chart_of_accounts_system_key_check" CHECK (("chart_of_accounts"."is_system_account" AND "chart_of_accounts"."system_key" IS NOT NULL) OR (NOT "chart_of_accounts"."is_system_account" AND "chart_of_accounts"."system_key" IS NULL)),
	CONSTRAINT "chart_of_accounts_parent_not_self_check" CHECK ("chart_of_accounts"."parent_account_id" IS NULL OR "chart_of_accounts"."parent_account_id" <> "chart_of_accounts"."id")
);--> statement-breakpoint

CREATE TABLE "journal_entries" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"business_id" uuid NOT NULL,
	"entry_date" date NOT NULL,
	"description" text NOT NULL,
	"currency" char(3) DEFAULT 'ETB' NOT NULL,
	"status" "journal_entry_status" DEFAULT 'draft' NOT NULL,
	"source_type" text DEFAULT 'manual' NOT NULL,
	"source_id" uuid,
	"idempotency_key" text NOT NULL,
	"request_hash" text NOT NULL,
	"created_by_user_id" uuid NOT NULL,
	"posted_by_user_id" uuid,
	"posted_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "journal_entries_currency_etb_check" CHECK ("journal_entries"."currency" = 'ETB'),
	CONSTRAINT "journal_entries_description_nonempty_check" CHECK (length(btrim("journal_entries"."description")) > 0),
	CONSTRAINT "journal_entries_source_pair_check" CHECK (("journal_entries"."source_type" = 'manual' AND "journal_entries"."source_id" IS NULL) OR ("journal_entries"."source_type" <> 'manual' AND "journal_entries"."source_id" IS NOT NULL)),
	CONSTRAINT "journal_entries_idempotency_check" CHECK (length("journal_entries"."idempotency_key") BETWEEN 1 AND 200 AND "journal_entries"."request_hash" ~ '^[0-9a-f]{64}$'),
	CONSTRAINT "journal_entries_posted_state_check" CHECK (("journal_entries"."status" = 'draft' AND "journal_entries"."posted_at" IS NULL AND "journal_entries"."posted_by_user_id" IS NULL) OR ("journal_entries"."status" = 'posted' AND "journal_entries"."posted_at" IS NOT NULL AND "journal_entries"."posted_by_user_id" IS NOT NULL))
);--> statement-breakpoint

CREATE TABLE "journal_entry_lines" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"business_id" uuid NOT NULL,
	"journal_entry_id" uuid NOT NULL,
	"line_number" integer NOT NULL,
	"account_id" uuid NOT NULL,
	"description" text,
	"debit_amount" numeric(18, 2) DEFAULT '0.00' NOT NULL,
	"credit_amount" numeric(18, 2) DEFAULT '0.00' NOT NULL,
	"founder_user_id" uuid,
	"financial_account_id" uuid,
	"expense_category_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "journal_entry_lines_number_positive_check" CHECK ("journal_entry_lines"."line_number" > 0),
	CONSTRAINT "journal_entry_lines_debit_credit_check" CHECK ("journal_entry_lines"."debit_amount" >= 0 AND "journal_entry_lines"."credit_amount" >= 0 AND (("journal_entry_lines"."debit_amount" > 0 AND "journal_entry_lines"."credit_amount" = 0) OR ("journal_entry_lines"."credit_amount" > 0 AND "journal_entry_lines"."debit_amount" = 0)))
);--> statement-breakpoint

CREATE TABLE "journal_entry_reversals" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"business_id" uuid NOT NULL,
	"original_entry_id" uuid NOT NULL,
	"reversal_entry_id" uuid NOT NULL,
	"reason" text NOT NULL,
	"idempotency_key" text NOT NULL,
	"request_hash" text NOT NULL,
	"reversed_by_user_id" uuid NOT NULL,
	"reversed_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "journal_entry_reversals_reason_nonempty_check" CHECK (length(btrim("journal_entry_reversals"."reason")) > 0),
	CONSTRAINT "journal_entry_reversals_idempotency_check" CHECK (length("journal_entry_reversals"."idempotency_key") BETWEEN 1 AND 200 AND "journal_entry_reversals"."request_hash" ~ '^[0-9a-f]{64}$'),
	CONSTRAINT "journal_entry_reversals_distinct_entries_check" CHECK ("journal_entry_reversals"."original_entry_id" <> "journal_entry_reversals"."reversal_entry_id")
);--> statement-breakpoint

ALTER TABLE "expense_categories" ADD COLUMN "ledger_account_id" uuid;--> statement-breakpoint
ALTER TABLE "financial_accounts" ADD COLUMN "ledger_account_id" uuid;--> statement-breakpoint

-- Create all referenced unique indexes before adding composite foreign keys.
CREATE UNIQUE INDEX "chart_of_accounts_business_code_idx" ON "chart_of_accounts" USING btree ("business_id","account_code");--> statement-breakpoint
CREATE UNIQUE INDEX "chart_of_accounts_id_business_idx" ON "chart_of_accounts" USING btree ("id","business_id");--> statement-breakpoint
CREATE UNIQUE INDEX "chart_of_accounts_business_system_key_idx" ON "chart_of_accounts" USING btree ("business_id","system_key") WHERE "system_key" IS NOT NULL;--> statement-breakpoint
CREATE INDEX "chart_of_accounts_business_type_active_idx" ON "chart_of_accounts" USING btree ("business_id","account_type","is_active");--> statement-breakpoint
CREATE UNIQUE INDEX "journal_entries_id_business_idx" ON "journal_entries" USING btree ("id","business_id");--> statement-breakpoint
CREATE UNIQUE INDEX "journal_entries_business_idempotency_idx" ON "journal_entries" USING btree ("business_id","idempotency_key");--> statement-breakpoint
CREATE UNIQUE INDEX "journal_entries_business_source_idx" ON "journal_entries" USING btree ("business_id","source_type","source_id") WHERE "source_id" IS NOT NULL;--> statement-breakpoint
CREATE INDEX "journal_entries_business_date_idx" ON "journal_entries" USING btree ("business_id","entry_date","created_at");--> statement-breakpoint
CREATE UNIQUE INDEX "journal_entry_lines_entry_number_idx" ON "journal_entry_lines" USING btree ("journal_entry_id","line_number");--> statement-breakpoint
CREATE INDEX "journal_entry_lines_business_entry_idx" ON "journal_entry_lines" USING btree ("business_id","journal_entry_id");--> statement-breakpoint
CREATE INDEX "journal_entry_lines_business_account_idx" ON "journal_entry_lines" USING btree ("business_id","account_id");--> statement-breakpoint
CREATE INDEX "journal_entry_lines_business_founder_idx" ON "journal_entry_lines" USING btree ("business_id","founder_user_id");--> statement-breakpoint
CREATE UNIQUE INDEX "journal_entry_reversals_original_business_idx" ON "journal_entry_reversals" USING btree ("original_entry_id","business_id");--> statement-breakpoint
CREATE UNIQUE INDEX "journal_entry_reversals_reversal_business_idx" ON "journal_entry_reversals" USING btree ("reversal_entry_id","business_id");--> statement-breakpoint
CREATE UNIQUE INDEX "journal_entry_reversals_business_idempotency_idx" ON "journal_entry_reversals" USING btree ("business_id","idempotency_key");--> statement-breakpoint
CREATE INDEX "journal_entry_reversals_business_date_idx" ON "journal_entry_reversals" USING btree ("business_id","reversed_at");--> statement-breakpoint

ALTER TABLE "chart_of_accounts" ADD CONSTRAINT "chart_of_accounts_business_id_businesses_id_fk" FOREIGN KEY ("business_id") REFERENCES "public"."businesses"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "chart_of_accounts" ADD CONSTRAINT "chart_of_accounts_parent_business_fk" FOREIGN KEY ("parent_account_id","business_id") REFERENCES "public"."chart_of_accounts"("id","business_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "journal_entries" ADD CONSTRAINT "journal_entries_business_id_businesses_id_fk" FOREIGN KEY ("business_id") REFERENCES "public"."businesses"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "journal_entries" ADD CONSTRAINT "journal_entries_created_by_auth_users_fk" FOREIGN KEY ("created_by_user_id") REFERENCES "auth"."users"("id") ON DELETE RESTRICT;--> statement-breakpoint
ALTER TABLE "journal_entries" ADD CONSTRAINT "journal_entries_posted_by_auth_users_fk" FOREIGN KEY ("posted_by_user_id") REFERENCES "auth"."users"("id") ON DELETE RESTRICT;--> statement-breakpoint
ALTER TABLE "journal_entry_lines" ADD CONSTRAINT "journal_entry_lines_business_id_businesses_id_fk" FOREIGN KEY ("business_id") REFERENCES "public"."businesses"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "journal_entry_lines" ADD CONSTRAINT "journal_entry_lines_entry_business_fk" FOREIGN KEY ("journal_entry_id","business_id") REFERENCES "public"."journal_entries"("id","business_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "journal_entry_lines" ADD CONSTRAINT "journal_entry_lines_account_business_fk" FOREIGN KEY ("account_id","business_id") REFERENCES "public"."chart_of_accounts"("id","business_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "journal_entry_lines" ADD CONSTRAINT "journal_entry_lines_founder_business_fk" FOREIGN KEY ("business_id","founder_user_id") REFERENCES "public"."business_members"("business_id","user_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "journal_entry_lines" ADD CONSTRAINT "journal_entry_lines_financial_account_business_fk" FOREIGN KEY ("financial_account_id","business_id") REFERENCES "public"."financial_accounts"("id","business_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "journal_entry_lines" ADD CONSTRAINT "journal_entry_lines_expense_category_business_fk" FOREIGN KEY ("expense_category_id","business_id") REFERENCES "public"."expense_categories"("id","business_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "journal_entry_reversals" ADD CONSTRAINT "journal_entry_reversals_business_id_businesses_id_fk" FOREIGN KEY ("business_id") REFERENCES "public"."businesses"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "journal_entry_reversals" ADD CONSTRAINT "journal_entry_reversals_original_business_fk" FOREIGN KEY ("original_entry_id","business_id") REFERENCES "public"."journal_entries"("id","business_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "journal_entry_reversals" ADD CONSTRAINT "journal_entry_reversals_reversal_business_fk" FOREIGN KEY ("reversal_entry_id","business_id") REFERENCES "public"."journal_entries"("id","business_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "journal_entry_reversals" ADD CONSTRAINT "journal_entry_reversals_reversed_by_auth_users_fk" FOREIGN KEY ("reversed_by_user_id") REFERENCES "auth"."users"("id") ON DELETE RESTRICT;--> statement-breakpoint
ALTER TABLE "expense_categories" ADD CONSTRAINT "expense_categories_ledger_account_business_fk" FOREIGN KEY ("ledger_account_id","business_id") REFERENCES "public"."chart_of_accounts"("id","business_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "financial_accounts" ADD CONSTRAINT "financial_accounts_ledger_account_business_fk" FOREIGN KEY ("ledger_account_id","business_id") REFERENCES "public"."chart_of_accounts"("id","business_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint

CREATE OR REPLACE FUNCTION "public"."validate_financial_account_ledger_mapping"()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = pg_catalog, public
AS $$
DECLARE
  mapped_type "public"."ledger_account_type";
  mapped_active boolean;
BEGIN
  IF NEW."ledger_account_id" IS NULL THEN
    RETURN NEW;
  END IF;
  SELECT coa."account_type", coa."is_active"
  INTO mapped_type, mapped_active
  FROM "public"."chart_of_accounts" coa
  WHERE coa."id" = NEW."ledger_account_id"
    AND coa."business_id" = NEW."business_id";
  IF mapped_type IS DISTINCT FROM 'asset'::"public"."ledger_account_type"
     OR mapped_active IS DISTINCT FROM true THEN
    RAISE EXCEPTION 'Financial accounts must map to an active asset account in the same business';
  END IF;
  RETURN NEW;
END;
$$;--> statement-breakpoint

CREATE TRIGGER "financial_accounts_validate_ledger_mapping"
  BEFORE INSERT OR UPDATE OF "ledger_account_id" ON "public"."financial_accounts"
  FOR EACH ROW EXECUTE FUNCTION "public"."validate_financial_account_ledger_mapping"();--> statement-breakpoint

CREATE OR REPLACE FUNCTION "public"."validate_expense_category_ledger_mapping"()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = pg_catalog, public
AS $$
DECLARE
  mapped_type "public"."ledger_account_type";
  mapped_active boolean;
BEGIN
  IF NEW."ledger_account_id" IS NULL THEN
    RETURN NEW;
  END IF;
  SELECT coa."account_type", coa."is_active"
  INTO mapped_type, mapped_active
  FROM "public"."chart_of_accounts" coa
  WHERE coa."id" = NEW."ledger_account_id"
    AND coa."business_id" = NEW."business_id";
  IF mapped_type IS DISTINCT FROM 'expense'::"public"."ledger_account_type"
     OR mapped_active IS DISTINCT FROM true THEN
    RAISE EXCEPTION 'Expense categories must map to an active expense account in the same business';
  END IF;
  RETURN NEW;
END;
$$;--> statement-breakpoint

CREATE TRIGGER "expense_categories_validate_ledger_mapping"
  BEFORE INSERT OR UPDATE OF "ledger_account_id" ON "public"."expense_categories"
  FOR EACH ROW EXECUTE FUNCTION "public"."validate_expense_category_ledger_mapping"();--> statement-breakpoint

INSERT INTO "public"."chart_of_accounts"
  ("business_id", "account_code", "name", "account_type", "system_key", "is_system_account")
SELECT b."id", defaults."account_code", defaults."name",
       defaults."account_type"::"public"."ledger_account_type",
       defaults."system_key", true
FROM "public"."businesses" b
CROSS JOIN (VALUES
  ('1000', 'Cash on hand', 'asset', 'cash_on_hand'),
  ('1010', 'Bank accounts', 'asset', 'bank_accounts'),
  ('1020', 'Mobile money', 'asset', 'mobile_money'),
  ('1090', 'Other financial assets', 'asset', 'other_financial_assets'),
  ('1200', 'Inventory', 'asset', 'inventory'),
  ('1300', 'Accounts receivable', 'asset', 'accounts_receivable'),
  ('2000', 'Accounts payable', 'liability', 'accounts_payable'),
  ('2050', 'Expense and vendor clearing', 'liability', 'expense_clearing'),
  ('2100', 'Founder reimbursement payable', 'liability', 'founder_reimbursement_payable'),
  ('2200', 'Founder loans payable', 'liability', 'founder_loans_payable'),
  ('3000', 'Founder capital contributions', 'equity', 'founder_capital_contributions'),
  ('3100', 'Retained earnings', 'equity', 'retained_earnings'),
  ('4000', 'Sales revenue', 'income', 'sales_revenue'),
  ('5000', 'Cost of goods sold', 'expense', 'cost_of_goods_sold'),
  ('5100', 'Operating expenses', 'expense', 'operating_expenses')
) AS defaults("account_code", "name", "account_type", "system_key")
ON CONFLICT ("business_id", "system_key") WHERE "system_key" IS NOT NULL DO NOTHING;--> statement-breakpoint

UPDATE "public"."financial_accounts" fa
SET "ledger_account_id" = coa."id"
FROM "public"."chart_of_accounts" coa
WHERE coa."business_id" = fa."business_id"
  AND coa."system_key" = CASE fa."account_type"
    WHEN 'cash' THEN 'cash_on_hand'
    WHEN 'bank' THEN 'bank_accounts'
    WHEN 'mobile_wallet' THEN 'mobile_money'
    WHEN 'other' THEN 'other_financial_assets'
  END
  AND fa."ledger_account_id" IS NULL;--> statement-breakpoint

CREATE OR REPLACE FUNCTION "public"."guard_chart_of_account_write"()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = pg_catalog, public
AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'Chart of account rows are retained; deactivate accounts instead';
  END IF;
  IF NEW."id" IS DISTINCT FROM OLD."id"
     OR NEW."business_id" IS DISTINCT FROM OLD."business_id"
     OR NEW."system_key" IS DISTINCT FROM OLD."system_key"
     OR NEW."is_system_account" IS DISTINCT FROM OLD."is_system_account" THEN
    RAISE EXCEPTION 'Chart of account identity is immutable';
  END IF;
  IF OLD."is_system_account"
     AND (
       NEW."account_code" IS DISTINCT FROM OLD."account_code"
       OR NEW."account_type" IS DISTINCT FROM OLD."account_type"
       OR NEW."parent_account_id" IS DISTINCT FROM OLD."parent_account_id"
     ) THEN
    RAISE EXCEPTION 'System account codes, types, and hierarchy are immutable';
  END IF;
  IF NEW."account_type" IS DISTINCT FROM OLD."account_type"
     AND (
       EXISTS (
         SELECT 1 FROM "public"."financial_accounts" fa
         WHERE fa."business_id" = OLD."business_id"
           AND fa."ledger_account_id" = OLD."id"
       )
       OR EXISTS (
         SELECT 1 FROM "public"."expense_categories" ec
         WHERE ec."business_id" = OLD."business_id"
           AND ec."ledger_account_id" = OLD."id"
       )
     ) THEN
    RAISE EXCEPTION 'Mapped chart account types cannot be changed';
  END IF;
  IF (
    NEW."account_code" IS DISTINCT FROM OLD."account_code"
    OR NEW."account_type" IS DISTINCT FROM OLD."account_type"
    OR NEW."parent_account_id" IS DISTINCT FROM OLD."parent_account_id"
  ) AND EXISTS (
    SELECT 1
    FROM "public"."journal_entry_lines" jel
    JOIN "public"."journal_entries" je
      ON je."id" = jel."journal_entry_id"
     AND je."business_id" = jel."business_id"
    WHERE jel."account_id" = OLD."id"
      AND jel."business_id" = OLD."business_id"
      AND je."status" = 'posted'
  ) THEN
    RAISE EXCEPTION 'Used chart account codes and types cannot be changed';
  END IF;
  RETURN NEW;
END;
$$;--> statement-breakpoint

CREATE TRIGGER "chart_of_accounts_write_guard"
  BEFORE UPDATE OR DELETE ON "public"."chart_of_accounts"
  FOR EACH ROW EXECUTE FUNCTION "public"."guard_chart_of_account_write"();--> statement-breakpoint

CREATE TRIGGER "chart_of_accounts_set_updated_at"
  BEFORE UPDATE ON "public"."chart_of_accounts"
  FOR EACH ROW EXECUTE FUNCTION "public"."set_updated_at"();--> statement-breakpoint

CREATE OR REPLACE FUNCTION "public"."guard_journal_entry_insert"()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = pg_catalog, public
AS $$
BEGIN
  IF NEW."status" <> 'draft'
     OR NEW."posted_at" IS NOT NULL
     OR NEW."posted_by_user_id" IS NOT NULL THEN
    RAISE EXCEPTION 'Journal entries must be created as drafts and posted transactionally';
  END IF;
  RETURN NEW;
END;
$$;--> statement-breakpoint

CREATE TRIGGER "journal_entries_insert_guard"
  BEFORE INSERT ON "public"."journal_entries"
  FOR EACH ROW EXECUTE FUNCTION "public"."guard_journal_entry_insert"();--> statement-breakpoint

CREATE OR REPLACE FUNCTION "public"."guard_journal_entry_write"()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = pg_catalog, public
AS $$
DECLARE
  line_count bigint;
  debit_total numeric(18,2);
  credit_total numeric(18,2);
BEGIN
  IF TG_OP = 'DELETE' THEN
    IF OLD."status" = 'posted' THEN
      RAISE EXCEPTION 'Posted journal entries are immutable';
    END IF;
    RETURN OLD;
  END IF;

  IF OLD."status" = 'posted' THEN
    RAISE EXCEPTION 'Posted journal entries are immutable; create a reversal entry';
  END IF;
  IF NEW."id" IS DISTINCT FROM OLD."id"
     OR NEW."business_id" IS DISTINCT FROM OLD."business_id"
     OR NEW."currency" IS DISTINCT FROM OLD."currency"
     OR NEW."source_type" IS DISTINCT FROM OLD."source_type"
     OR NEW."source_id" IS DISTINCT FROM OLD."source_id"
     OR NEW."idempotency_key" IS DISTINCT FROM OLD."idempotency_key"
     OR NEW."request_hash" IS DISTINCT FROM OLD."request_hash"
     OR NEW."created_by_user_id" IS DISTINCT FROM OLD."created_by_user_id"
     OR NEW."created_at" IS DISTINCT FROM OLD."created_at" THEN
    RAISE EXCEPTION 'Journal entry identity and origin are immutable';
  END IF;
  IF NEW."status" IS DISTINCT FROM OLD."status"
     AND NOT (OLD."status" = 'draft' AND NEW."status" = 'posted') THEN
    RAISE EXCEPTION 'Invalid journal entry status transition';
  END IF;

  IF NEW."status" = 'posted' THEN
    SELECT count(*), COALESCE(sum(jel."debit_amount"), 0), COALESCE(sum(jel."credit_amount"), 0)
    INTO line_count, debit_total, credit_total
    FROM "public"."journal_entry_lines" jel
    WHERE jel."business_id" = NEW."business_id"
      AND jel."journal_entry_id" = NEW."id";
    IF line_count < 2 OR debit_total <= 0 OR debit_total <> credit_total THEN
      RAISE EXCEPTION 'A journal entry must have at least two lines and equal positive debit and credit totals';
    END IF;
  END IF;
  RETURN NEW;
END;
$$;--> statement-breakpoint

CREATE TRIGGER "journal_entries_write_guard"
  BEFORE UPDATE OR DELETE ON "public"."journal_entries"
  FOR EACH ROW EXECUTE FUNCTION "public"."guard_journal_entry_write"();--> statement-breakpoint

CREATE OR REPLACE FUNCTION "public"."guard_journal_entry_line_write"()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = pg_catalog, public
AS $$
DECLARE
  target_status "public"."journal_entry_status";
  target_source_type text;
  target_account_type "public"."ledger_account_type";
  target_account_active boolean;
  founder_is_current boolean;
BEGIN
  IF TG_OP = 'UPDATE' OR TG_OP = 'DELETE' THEN
    SELECT je."status" INTO target_status
    FROM "public"."journal_entries" je
    WHERE je."id" = OLD."journal_entry_id"
      AND je."business_id" = OLD."business_id"
    FOR UPDATE;
    IF target_status IS DISTINCT FROM 'draft'::"public"."journal_entry_status" THEN
      RAISE EXCEPTION 'Journal lines belonging to posted entries are immutable';
    END IF;
  END IF;

  IF TG_OP <> 'DELETE' THEN
    SELECT je."status", je."source_type"
    INTO target_status, target_source_type
    FROM "public"."journal_entries" je
    WHERE je."id" = NEW."journal_entry_id"
      AND je."business_id" = NEW."business_id"
    FOR UPDATE;
    IF target_status IS DISTINCT FROM 'draft'::"public"."journal_entry_status" THEN
      RAISE EXCEPTION 'Journal lines may only be changed while the entry is a draft';
    END IF;
    SELECT coa."account_type", coa."is_active"
    INTO target_account_type, target_account_active
    FROM "public"."chart_of_accounts" coa
    WHERE coa."id" = NEW."account_id"
      AND coa."business_id" = NEW."business_id";
    IF target_account_type IS NULL
       OR (
         NOT target_account_active
         AND target_source_type <> 'journal_entry_reversal'
       ) THEN
      RAISE EXCEPTION 'Journal lines require an active chart account in the same business';
    END IF;
    IF NEW."founder_user_id" IS NOT NULL
       AND target_account_type NOT IN (
         'liability'::"public"."ledger_account_type",
         'equity'::"public"."ledger_account_type"
       ) THEN
      RAISE EXCEPTION 'Founder dimensions are only valid on liability or equity accounts';
    END IF;
    IF NEW."founder_user_id" IS NOT NULL THEN
      SELECT EXISTS (
        SELECT 1
        FROM "public"."business_members" bm
        WHERE bm."business_id" = NEW."business_id"
          AND bm."user_id" = NEW."founder_user_id"
          AND bm."role" = 'partner'
          AND bm."ownership_shares" = 1
      ) INTO founder_is_current;
      IF NOT founder_is_current AND NOT EXISTS (
        SELECT 1
        FROM "public"."journal_entry_lines" prior_line
        JOIN "public"."journal_entries" prior_entry
          ON prior_entry."id" = prior_line."journal_entry_id"
         AND prior_entry."business_id" = prior_line."business_id"
        WHERE prior_line."business_id" = NEW."business_id"
          AND prior_line."founder_user_id" = NEW."founder_user_id"
          AND prior_entry."status" = 'posted'::"public"."journal_entry_status"
      ) THEN
        RAISE EXCEPTION 'Founder subledger requires a one-share partner or an established historical subledger';
      END IF;
    END IF;
    IF target_source_type <> 'journal_entry_reversal'
       AND NEW."financial_account_id" IS NOT NULL AND NOT EXISTS (
      SELECT 1
      FROM "public"."financial_accounts" fa
      WHERE fa."id" = NEW."financial_account_id"
        AND fa."business_id" = NEW."business_id"
        AND fa."ledger_account_id" = NEW."account_id"
    ) THEN
      RAISE EXCEPTION 'Journal line financial account does not match its ledger mapping';
    END IF;
    IF target_source_type <> 'journal_entry_reversal'
       AND NEW."expense_category_id" IS NOT NULL AND NOT EXISTS (
      SELECT 1
      FROM "public"."expense_categories" ec
      WHERE ec."id" = NEW."expense_category_id"
        AND ec."business_id" = NEW."business_id"
        AND ec."ledger_account_id" = NEW."account_id"
    ) THEN
      RAISE EXCEPTION 'Journal line expense category does not match its ledger mapping';
    END IF;
  END IF;
  IF TG_OP = 'DELETE' THEN
    RETURN OLD;
  END IF;
  RETURN NEW;
END;
$$;--> statement-breakpoint

CREATE TRIGGER "journal_entry_lines_write_guard"
  BEFORE INSERT OR UPDATE OR DELETE ON "public"."journal_entry_lines"
  FOR EACH ROW EXECUTE FUNCTION "public"."guard_journal_entry_line_write"();--> statement-breakpoint

CREATE OR REPLACE FUNCTION "public"."guard_journal_entry_reversal_insert"()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = pg_catalog, public
AS $$
DECLARE
  original_status "public"."journal_entry_status";
  reversal_status "public"."journal_entry_status";
  reversal_source_id uuid;
BEGIN
  SELECT je."status" INTO original_status
  FROM "public"."journal_entries" je
  WHERE je."id" = NEW."original_entry_id"
    AND je."business_id" = NEW."business_id"
  FOR UPDATE;
  SELECT je."status", je."source_id" INTO reversal_status, reversal_source_id
  FROM "public"."journal_entries" je
  WHERE je."id" = NEW."reversal_entry_id"
    AND je."business_id" = NEW."business_id"
  FOR UPDATE;
  IF original_status IS DISTINCT FROM 'posted'::"public"."journal_entry_status"
     OR reversal_status IS DISTINCT FROM 'posted'::"public"."journal_entry_status"
     OR reversal_source_id IS DISTINCT FROM NEW."id" THEN
    RAISE EXCEPTION 'Reversal records must link a posted original to its posted compensating entry';
  END IF;

  IF EXISTS (
    SELECT 1
    FROM (
      SELECT jel."line_number", jel."account_id", jel."description",
             jel."debit_amount", jel."credit_amount", jel."founder_user_id",
             jel."financial_account_id", jel."expense_category_id"
      FROM "public"."journal_entry_lines" jel
      WHERE jel."business_id" = NEW."business_id"
        AND jel."journal_entry_id" = NEW."original_entry_id"
    ) original_line
    FULL JOIN (
      SELECT jel."line_number", jel."account_id", jel."description",
             jel."debit_amount", jel."credit_amount", jel."founder_user_id",
             jel."financial_account_id", jel."expense_category_id"
      FROM "public"."journal_entry_lines" jel
      WHERE jel."business_id" = NEW."business_id"
        AND jel."journal_entry_id" = NEW."reversal_entry_id"
    ) reversal_line USING ("line_number")
    WHERE original_line."line_number" IS NULL
       OR reversal_line."line_number" IS NULL
       OR reversal_line."account_id" IS DISTINCT FROM original_line."account_id"
       OR reversal_line."description" IS DISTINCT FROM original_line."description"
       OR reversal_line."debit_amount" IS DISTINCT FROM original_line."credit_amount"
       OR reversal_line."credit_amount" IS DISTINCT FROM original_line."debit_amount"
       OR reversal_line."founder_user_id" IS DISTINCT FROM original_line."founder_user_id"
       OR reversal_line."financial_account_id" IS DISTINCT FROM original_line."financial_account_id"
       OR reversal_line."expense_category_id" IS DISTINCT FROM original_line."expense_category_id"
  ) THEN
    RAISE EXCEPTION 'Compensating journal entry must exactly reverse the original lines';
  END IF;
  RETURN NEW;
END;
$$;--> statement-breakpoint

CREATE TRIGGER "journal_entry_reversals_insert_guard"
  BEFORE INSERT ON "public"."journal_entry_reversals"
  FOR EACH ROW EXECUTE FUNCTION "public"."guard_journal_entry_reversal_insert"();--> statement-breakpoint

CREATE OR REPLACE FUNCTION "public"."prevent_journal_entry_reversal_mutation"()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = pg_catalog, public
AS $$
BEGIN
  RAISE EXCEPTION 'Journal entry reversals are append-only';
END;
$$;--> statement-breakpoint

CREATE TRIGGER "journal_entry_reversals_append_only"
  BEFORE UPDATE OR DELETE ON "public"."journal_entry_reversals"
  FOR EACH ROW EXECUTE FUNCTION "public"."prevent_journal_entry_reversal_mutation"();--> statement-breakpoint

ALTER TABLE "public"."chart_of_accounts" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "public"."journal_entries" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "public"."journal_entry_lines" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "public"."journal_entry_reversals" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint

CREATE POLICY "chart_of_accounts_select_finance_viewer"
  ON "public"."chart_of_accounts"
  FOR SELECT TO authenticated
  USING ("public"."has_business_role"(
    "business_id",
    ARRAY['partner', 'manager', 'accountant']::"public"."member_role"[]
  ));--> statement-breakpoint

CREATE POLICY "journal_entries_select_finance_viewer"
  ON "public"."journal_entries"
  FOR SELECT TO authenticated
  USING ("public"."has_business_role"(
    "business_id",
    ARRAY['partner', 'manager', 'accountant']::"public"."member_role"[]
  ));--> statement-breakpoint

CREATE POLICY "journal_entry_lines_select_finance_viewer"
  ON "public"."journal_entry_lines"
  FOR SELECT TO authenticated
  USING ("public"."has_business_role"(
    "business_id",
    ARRAY['partner', 'manager', 'accountant']::"public"."member_role"[]
  ));--> statement-breakpoint

CREATE POLICY "journal_entry_reversals_select_finance_viewer"
  ON "public"."journal_entry_reversals"
  FOR SELECT TO authenticated
  USING ("public"."has_business_role"(
    "business_id",
    ARRAY['partner', 'manager', 'accountant']::"public"."member_role"[]
  ));--> statement-breakpoint
