CREATE TYPE "public"."expense_funding_treatment" AS ENUM('company_funds', 'personal_funds', 'founder_loan', 'capital_contribution');--> statement-breakpoint
CREATE TABLE "expense_allocations" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"business_id" uuid NOT NULL,
	"approval_round_id" uuid NOT NULL,
	"expense_id" uuid NOT NULL,
	"expense_revision_number" integer NOT NULL,
	"founder_user_id" uuid NOT NULL,
	"founder_name_snapshot" text,
	"allocation_order" integer NOT NULL,
	"allocation_amount" numeric(18, 2) NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "expense_allocations_order_positive_check" CHECK ("expense_allocations"."allocation_order" > 0),
	CONSTRAINT "expense_allocations_amount_nonnegative_check" CHECK ("expense_allocations"."allocation_amount" >= 0)
);
--> statement-breakpoint
CREATE TABLE "founder_reimbursement_payment_reversals" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"business_id" uuid NOT NULL,
	"reimbursement_payment_id" uuid NOT NULL,
	"expense_id" uuid NOT NULL,
	"founder_user_id" uuid NOT NULL,
	"amount" numeric(18, 2) NOT NULL,
	"reason" text NOT NULL,
	"idempotency_key" text NOT NULL,
	"request_hash" text NOT NULL,
	"reversed_by_user_id" uuid NOT NULL,
	"reversed_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "founder_reimbursement_payment_reversals_amount_positive_check" CHECK ("founder_reimbursement_payment_reversals"."amount" > 0),
	CONSTRAINT "founder_reimbursement_payment_reversals_reason_nonempty_check" CHECK (length(btrim("founder_reimbursement_payment_reversals"."reason")) > 0),
	CONSTRAINT "founder_reimbursement_payment_reversals_idempotency_check" CHECK (length("founder_reimbursement_payment_reversals"."idempotency_key") BETWEEN 1 AND 200 AND "founder_reimbursement_payment_reversals"."request_hash" ~ '^[0-9a-f]{64}$')
);
--> statement-breakpoint
CREATE TABLE "founder_reimbursement_payments" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"business_id" uuid NOT NULL,
	"expense_id" uuid NOT NULL,
	"founder_user_id" uuid NOT NULL,
	"financial_account_id" uuid NOT NULL,
	"payment_method" "expense_payment_method" NOT NULL,
	"amount" numeric(18, 2) NOT NULL,
	"payment_date" date NOT NULL,
	"external_reference" text,
	"notes" text,
	"idempotency_key" text NOT NULL,
	"request_hash" text NOT NULL,
	"paid_by_user_id" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "founder_reimbursement_payments_amount_positive_check" CHECK ("founder_reimbursement_payments"."amount" > 0),
	CONSTRAINT "founder_reimbursement_payments_idempotency_check" CHECK (length("founder_reimbursement_payments"."idempotency_key") BETWEEN 1 AND 200 AND "founder_reimbursement_payments"."request_hash" ~ '^[0-9a-f]{64}$')
);
--> statement-breakpoint
ALTER TABLE "expense_approval_rounds" ADD COLUMN "funding_treatment" "expense_funding_treatment";--> statement-breakpoint
ALTER TABLE "expenses" ADD COLUMN "funding_treatment" "expense_funding_treatment";--> statement-breakpoint
ALTER TABLE "journal_entry_lines" ADD COLUMN "source_expense_id" uuid;--> statement-breakpoint
CREATE UNIQUE INDEX "expense_allocations_round_founder_idx" ON "expense_allocations" USING btree ("approval_round_id","founder_user_id");--> statement-breakpoint
CREATE UNIQUE INDEX "expense_allocations_round_order_idx" ON "expense_allocations" USING btree ("approval_round_id","allocation_order");--> statement-breakpoint
CREATE UNIQUE INDEX "expense_allocations_id_business_idx" ON "expense_allocations" USING btree ("id","business_id");--> statement-breakpoint
CREATE INDEX "expense_allocations_expense_revision_idx" ON "expense_allocations" USING btree ("business_id","expense_id","expense_revision_number");--> statement-breakpoint
CREATE UNIQUE INDEX "founder_reimbursement_payment_reversals_business_idempotency_idx" ON "founder_reimbursement_payment_reversals" USING btree ("business_id","idempotency_key");--> statement-breakpoint
CREATE INDEX "founder_reimbursement_payment_reversals_payment_idx" ON "founder_reimbursement_payment_reversals" USING btree ("business_id","reimbursement_payment_id");--> statement-breakpoint
CREATE UNIQUE INDEX "founder_reimbursement_payments_business_idempotency_idx" ON "founder_reimbursement_payments" USING btree ("business_id","idempotency_key");--> statement-breakpoint
CREATE UNIQUE INDEX "founder_reimbursement_payments_id_business_idx" ON "founder_reimbursement_payments" USING btree ("id","business_id");--> statement-breakpoint
CREATE INDEX "founder_reimbursement_payments_expense_founder_idx" ON "founder_reimbursement_payments" USING btree ("business_id","expense_id","founder_user_id","created_at");--> statement-breakpoint
ALTER TABLE "expense_allocations" ADD CONSTRAINT "expense_allocations_business_id_businesses_id_fk" FOREIGN KEY ("business_id") REFERENCES "public"."businesses"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "expense_allocations" ADD CONSTRAINT "expense_allocations_approval_revision_fk" FOREIGN KEY ("approval_round_id","business_id","expense_id","expense_revision_number") REFERENCES "public"."expense_approval_rounds"("id","business_id","expense_id","revision_number") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "expense_allocations" ADD CONSTRAINT "expense_allocations_founder_business_fk" FOREIGN KEY ("business_id","founder_user_id") REFERENCES "public"."business_members"("business_id","user_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "founder_reimbursement_payment_reversals" ADD CONSTRAINT "founder_reimbursement_payment_reversals_business_id_businesses_id_fk" FOREIGN KEY ("business_id") REFERENCES "public"."businesses"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "founder_reimbursement_payment_reversals" ADD CONSTRAINT "founder_reimbursement_payment_reversals_payment_business_fk" FOREIGN KEY ("reimbursement_payment_id","business_id") REFERENCES "public"."founder_reimbursement_payments"("id","business_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "founder_reimbursement_payment_reversals" ADD CONSTRAINT "founder_reimbursement_payment_reversals_expense_business_fk" FOREIGN KEY ("expense_id","business_id") REFERENCES "public"."expenses"("id","business_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "founder_reimbursement_payment_reversals" ADD CONSTRAINT "founder_reimbursement_payment_reversals_founder_business_fk" FOREIGN KEY ("business_id","founder_user_id") REFERENCES "public"."business_members"("business_id","user_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "founder_reimbursement_payment_reversals" ADD CONSTRAINT "founder_reimbursement_payment_reversals_actor_auth_users_fk" FOREIGN KEY ("reversed_by_user_id") REFERENCES "auth"."users"("id") ON DELETE RESTRICT;--> statement-breakpoint
ALTER TABLE "founder_reimbursement_payments" ADD CONSTRAINT "founder_reimbursement_payments_business_id_businesses_id_fk" FOREIGN KEY ("business_id") REFERENCES "public"."businesses"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "founder_reimbursement_payments" ADD CONSTRAINT "founder_reimbursement_payments_expense_business_fk" FOREIGN KEY ("expense_id","business_id") REFERENCES "public"."expenses"("id","business_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "founder_reimbursement_payments" ADD CONSTRAINT "founder_reimbursement_payments_founder_business_fk" FOREIGN KEY ("business_id","founder_user_id") REFERENCES "public"."business_members"("business_id","user_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "founder_reimbursement_payments" ADD CONSTRAINT "founder_reimbursement_payments_account_business_fk" FOREIGN KEY ("financial_account_id","business_id") REFERENCES "public"."financial_accounts"("id","business_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "founder_reimbursement_payments" ADD CONSTRAINT "founder_reimbursement_payments_actor_auth_users_fk" FOREIGN KEY ("paid_by_user_id") REFERENCES "auth"."users"("id") ON DELETE RESTRICT;--> statement-breakpoint
ALTER TABLE "journal_entry_lines" ADD CONSTRAINT "journal_entry_lines_source_expense_business_fk" FOREIGN KEY ("source_expense_id","business_id") REFERENCES "public"."expenses"("id","business_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "journal_entry_lines_business_expense_idx" ON "journal_entry_lines" USING btree ("business_id","source_expense_id");--> statement-breakpoint

CREATE OR REPLACE FUNCTION "public"."guard_expense_funding_treatment_revision"()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = pg_catalog, public
AS $$
BEGIN
  IF NEW."funding_treatment" IS DISTINCT FROM OLD."funding_treatment" THEN
    IF OLD."status" IN ('posted', 'voided') THEN
      RAISE EXCEPTION 'Posted or voided expenses cannot change funding treatment';
    END IF;
    IF EXISTS (
      SELECT 1
      FROM "public"."expense_payments" ep
      WHERE ep."business_id" = OLD."business_id"
        AND ep."expense_id" = OLD."id"
    ) THEN
      RAISE EXCEPTION 'An expense with payment history cannot change funding treatment';
    END IF;
    IF NEW."revision_number" = OLD."revision_number" THEN
      NEW."revision_number" := OLD."revision_number" + 1;
    END IF;
    NEW."status" := 'draft';
    NEW."updated_at" := pg_catalog.now();
  END IF;
  RETURN NEW;
END;
$$;--> statement-breakpoint

CREATE TRIGGER "expenses_funding_treatment_revision_guard"
  BEFORE UPDATE OF "funding_treatment" ON "public"."expenses"
  FOR EACH ROW EXECUTE FUNCTION "public"."guard_expense_funding_treatment_revision"();--> statement-breakpoint

CREATE OR REPLACE FUNCTION "public"."guard_expense_approval_funding_snapshot"()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = pg_catalog, public
AS $$
DECLARE
  expense_record "public"."expenses"%ROWTYPE;
BEGIN
  SELECT e.* INTO expense_record
  FROM "public"."expenses" e
  WHERE e."id" = NEW."expense_id"
    AND e."business_id" = NEW."business_id"
  FOR UPDATE;
  IF NOT FOUND
     OR expense_record."status" <> 'draft'
     OR expense_record."revision_number" <> NEW."revision_number"
     OR expense_record."funding_treatment" IS NULL
     OR expense_record."funding_treatment" IS DISTINCT FROM NEW."funding_treatment" THEN
    RAISE EXCEPTION 'Approval rounds require the selected funding treatment for the current draft revision';
  END IF;
  RETURN NEW;
END;
$$;--> statement-breakpoint

CREATE TRIGGER "expense_approval_rounds_funding_snapshot_guard"
  BEFORE INSERT ON "public"."expense_approval_rounds"
  FOR EACH ROW EXECUTE FUNCTION "public"."guard_expense_approval_funding_snapshot"();--> statement-breakpoint

CREATE OR REPLACE FUNCTION "public"."guard_expense_approval_funding_immutability"()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = pg_catalog, public
AS $$
BEGIN
  IF NEW."funding_treatment" IS DISTINCT FROM OLD."funding_treatment" THEN
    RAISE EXCEPTION 'Approval-round funding treatment is immutable';
  END IF;
  RETURN NEW;
END;
$$;--> statement-breakpoint

CREATE TRIGGER "expense_approval_rounds_funding_immutability"
  BEFORE UPDATE OF "funding_treatment" ON "public"."expense_approval_rounds"
  FOR EACH ROW EXECUTE FUNCTION "public"."guard_expense_approval_funding_immutability"();--> statement-breakpoint

CREATE OR REPLACE FUNCTION "public"."guard_expense_allocation_insert"()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = pg_catalog, public
AS $$
DECLARE
  expense_status "public"."expense_status";
  expense_revision integer;
  expense_treatment "public"."expense_funding_treatment";
  round_status "public"."expense_approval_round_status";
  round_treatment "public"."expense_funding_treatment";
  valid_founder boolean;
BEGIN
  SELECT e."status", e."revision_number", e."funding_treatment",
         r."status", r."funding_treatment"
  INTO expense_status, expense_revision, expense_treatment,
       round_status, round_treatment
  FROM "public"."expenses" e
  JOIN "public"."expense_approval_rounds" r
    ON r."id" = NEW."approval_round_id"
   AND r."business_id" = e."business_id"
   AND r."expense_id" = e."id"
   AND r."revision_number" = NEW."expense_revision_number"
  WHERE e."id" = NEW."expense_id"
    AND e."business_id" = NEW."business_id"
  FOR UPDATE OF e, r;
  IF NOT FOUND
     OR expense_status <> 'draft'
     OR expense_revision <> NEW."expense_revision_number"
     OR expense_treatment IS NULL
     OR expense_treatment IS DISTINCT FROM round_treatment
     OR round_status <> 'pending' THEN
    RAISE EXCEPTION 'Allocation snapshot must match the pending approval revision and funding treatment';
  END IF;
  SELECT EXISTS (
    SELECT 1
    FROM "public"."expense_approvals" a
    JOIN "public"."business_members" bm
      ON bm."business_id" = a."business_id"
     AND bm."user_id" = a."founder_user_id"
    WHERE a."approval_round_id" = NEW."approval_round_id"
      AND a."business_id" = NEW."business_id"
      AND a."expense_id" = NEW."expense_id"
      AND a."expense_revision_number" = NEW."expense_revision_number"
      AND a."founder_user_id" = NEW."founder_user_id"
      AND a."decision" = 'pending'
      AND bm."role" = 'partner'
      AND bm."status" = 'active'
      AND bm."ownership_shares" = 1
  ) INTO valid_founder;
  IF NOT valid_founder THEN
    RAISE EXCEPTION 'Expense allocations require an approval record for an active one-share founder';
  END IF;
  RETURN NEW;
END;
$$;--> statement-breakpoint

CREATE TRIGGER "expense_allocations_insert_guard"
  BEFORE INSERT ON "public"."expense_allocations"
  FOR EACH ROW EXECUTE FUNCTION "public"."guard_expense_allocation_insert"();--> statement-breakpoint

CREATE OR REPLACE FUNCTION "public"."prevent_expense_allocation_mutation"()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = pg_catalog, public
AS $$
BEGIN
  RAISE EXCEPTION 'Expense allocation snapshots are immutable; create a new expense revision';
END;
$$;--> statement-breakpoint

CREATE TRIGGER "expense_allocations_append_only"
  BEFORE UPDATE OR DELETE ON "public"."expense_allocations"
  FOR EACH ROW EXECUTE FUNCTION "public"."prevent_expense_allocation_mutation"();--> statement-breakpoint

CREATE OR REPLACE FUNCTION "public"."assert_expense_allocation_snapshot"(
  target_business_id uuid,
  target_expense_id uuid,
  target_revision integer
)
RETURNS void
LANGUAGE plpgsql
SET search_path = pg_catalog, public
AS $$
DECLARE
  target_expense "public"."expenses"%ROWTYPE;
  allocation_count integer;
  allocation_total numeric(18,2);
  approval_count integer;
BEGIN
  SELECT e.* INTO target_expense
  FROM "public"."expenses" e
  WHERE e."id" = target_expense_id
    AND e."business_id" = target_business_id;
  IF NOT FOUND
     OR target_expense."revision_number" <> target_revision
     OR target_expense."status" NOT IN ('pending_approval', 'approved') THEN
    RETURN;
  END IF;
  SELECT count(*), COALESCE(sum(a."allocation_amount"), 0)
  INTO allocation_count, allocation_total
  FROM "public"."expense_allocations" a
  WHERE a."business_id" = target_business_id
    AND a."expense_id" = target_expense_id
    AND a."expense_revision_number" = target_revision;
  SELECT count(*) INTO approval_count
  FROM "public"."expense_approvals" a
  JOIN "public"."expense_approval_rounds" r
    ON r."id" = a."approval_round_id"
   AND r."business_id" = a."business_id"
  WHERE a."business_id" = target_business_id
    AND a."expense_id" = target_expense_id
    AND a."expense_revision_number" = target_revision
    AND r."funding_treatment" = target_expense."funding_treatment"
    AND (
      (
        target_expense."status" = 'pending_approval'
        AND r."status" = 'pending'
      )
      OR (
        target_expense."status" = 'approved'
        AND r."status" = 'approved'
        AND a."decision" = 'approved'
      )
    );
  IF allocation_count <> 3
     OR allocation_total <> target_expense."amount"
     OR approval_count <> 3 THEN
    RAISE EXCEPTION 'Current expense revision requires three founder allocations summing exactly to the expense amount and matching its approval round';
  END IF;
END;
$$;--> statement-breakpoint

CREATE OR REPLACE FUNCTION "public"."check_expense_allocation_snapshot_from_allocation"()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = pg_catalog, public
AS $$
BEGIN
  PERFORM "public"."assert_expense_allocation_snapshot"(
    NEW."business_id", NEW."expense_id", NEW."expense_revision_number"
  );
  RETURN NULL;
END;
$$;--> statement-breakpoint

CREATE CONSTRAINT TRIGGER "expense_allocations_exact_snapshot"
  AFTER INSERT ON "public"."expense_allocations"
  DEFERRABLE INITIALLY DEFERRED
  FOR EACH ROW EXECUTE FUNCTION "public"."check_expense_allocation_snapshot_from_allocation"();--> statement-breakpoint

CREATE OR REPLACE FUNCTION "public"."check_expense_allocation_snapshot_from_expense"()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = pg_catalog, public
AS $$
BEGIN
  IF NEW."status" IS DISTINCT FROM OLD."status"
     OR NEW."revision_number" IS DISTINCT FROM OLD."revision_number"
     OR NEW."funding_treatment" IS DISTINCT FROM OLD."funding_treatment" THEN
    PERFORM "public"."assert_expense_allocation_snapshot"(
      NEW."business_id", NEW."id", NEW."revision_number"
    );
  END IF;
  RETURN NULL;
END;
$$;--> statement-breakpoint

CREATE CONSTRAINT TRIGGER "expenses_allocation_snapshot_consistency"
  AFTER UPDATE ON "public"."expenses"
  DEFERRABLE INITIALLY DEFERRED
  FOR EACH ROW EXECUTE FUNCTION "public"."check_expense_allocation_snapshot_from_expense"();--> statement-breakpoint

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
  reversal_source boolean;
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
    reversal_source := target_source_type IN (
      'journal_entry_reversal',
      'expense_payment_reversal',
      'founder_reimbursement_reversal'
    );
    SELECT coa."account_type", coa."is_active"
    INTO target_account_type, target_account_active
    FROM "public"."chart_of_accounts" coa
    WHERE coa."id" = NEW."account_id"
      AND coa."business_id" = NEW."business_id";
    IF target_account_type IS NULL
       OR (NOT target_account_active AND NOT reversal_source) THEN
      RAISE EXCEPTION 'Journal lines require a chart account in the same business';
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
        SELECT 1 FROM "public"."business_members" bm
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
    IF NOT reversal_source
       AND NEW."financial_account_id" IS NOT NULL AND NOT EXISTS (
      SELECT 1 FROM "public"."financial_accounts" fa
      WHERE fa."id" = NEW."financial_account_id"
        AND fa."business_id" = NEW."business_id"
        AND fa."ledger_account_id" = NEW."account_id"
    ) THEN
      RAISE EXCEPTION 'Journal line financial account does not match its ledger mapping';
    END IF;
    IF NOT reversal_source
       AND NEW."expense_category_id" IS NOT NULL AND NOT EXISTS (
      SELECT 1 FROM "public"."expense_categories" ec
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

CREATE OR REPLACE FUNCTION "public"."guard_journal_entry_reversal_expense_reference"()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = pg_catalog, public
AS $$
BEGIN
  IF EXISTS (
    SELECT 1
    FROM (
      SELECT jel."line_number", jel."source_expense_id"
      FROM "public"."journal_entry_lines" jel
      WHERE jel."business_id" = NEW."business_id"
        AND jel."journal_entry_id" = NEW."original_entry_id"
    ) original_line
    FULL JOIN (
      SELECT jel."line_number", jel."source_expense_id"
      FROM "public"."journal_entry_lines" jel
      WHERE jel."business_id" = NEW."business_id"
        AND jel."journal_entry_id" = NEW."reversal_entry_id"
    ) reversal_line USING ("line_number")
    WHERE original_line."line_number" IS NULL
       OR reversal_line."line_number" IS NULL
       OR reversal_line."source_expense_id"
          IS DISTINCT FROM original_line."source_expense_id"
  ) THEN
    RAISE EXCEPTION 'Compensating journal entry must preserve source expense references';
  END IF;
  RETURN NEW;
END;
$$;--> statement-breakpoint

CREATE TRIGGER "journal_entry_reversals_expense_reference_guard"
  BEFORE INSERT ON "public"."journal_entry_reversals"
  FOR EACH ROW EXECUTE FUNCTION "public"."guard_journal_entry_reversal_expense_reference"();--> statement-breakpoint

CREATE OR REPLACE FUNCTION "public"."guard_expense_payment_funding_treatment"()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = pg_catalog, public
AS $$
DECLARE
  expense_record "public"."expenses"%ROWTYPE;
  round_treatment "public"."expense_funding_treatment";
  valid_founder boolean;
BEGIN
  SELECT e.* INTO expense_record
  FROM "public"."expenses" e
  WHERE e."id" = NEW."expense_id"
    AND e."business_id" = NEW."business_id"
  FOR UPDATE;
  IF NOT FOUND
     OR expense_record."status" <> 'approved'
     OR expense_record."funding_treatment" IS NULL THEN
    RAISE EXCEPTION 'Payment requires an approved expense with an explicit funding treatment';
  END IF;
  SELECT r."funding_treatment" INTO round_treatment
  FROM "public"."expense_approval_rounds" r
  WHERE r."business_id" = NEW."business_id"
    AND r."expense_id" = NEW."expense_id"
    AND r."revision_number" = expense_record."revision_number"
    AND r."status" = 'approved';
  IF round_treatment IS DISTINCT FROM expense_record."funding_treatment" THEN
    RAISE EXCEPTION 'Payment funding treatment does not match the approved revision';
  END IF;
  IF (
    NEW."payment_source" = 'company_account'
    AND round_treatment <> 'company_funds'
  ) OR (
    NEW."payment_source" = 'personal_funds'
    AND round_treatment = 'company_funds'
  ) THEN
    RAISE EXCEPTION 'Payment source conflicts with the approved funding treatment';
  END IF;
  SELECT EXISTS (
    SELECT 1 FROM "public"."business_members" bm
    WHERE bm."business_id" = NEW."business_id"
      AND bm."user_id" = NEW."paid_by_user_id"
      AND bm."role" = 'partner'
      AND bm."status" = 'active'
      AND bm."ownership_shares" = 1
  ) INTO valid_founder;
  IF NOT valid_founder THEN
    RAISE EXCEPTION 'Payment actor must be an active one-share founder';
  END IF;
  IF NEW."payment_source" = 'personal_funds' AND NOT EXISTS (
    SELECT 1 FROM "public"."expense_allocations" a
    WHERE a."business_id" = NEW."business_id"
      AND a."expense_id" = NEW."expense_id"
      AND a."expense_revision_number" = expense_record."revision_number"
      AND a."founder_user_id" = NEW."paid_by_user_id"
  ) THEN
    RAISE EXCEPTION 'Personal payment actor must be included in the approved allocation snapshot';
  END IF;
  IF NOT EXISTS (
    SELECT 1
    FROM "public"."expense_approval_rounds" r
    JOIN "public"."journal_entries" je
      ON je."business_id" = r."business_id"
     AND je."source_type" = 'expense_recognition'
     AND je."source_id" = r."id"
     AND je."status" = 'posted'
    WHERE r."business_id" = NEW."business_id"
      AND r."expense_id" = NEW."expense_id"
      AND r."revision_number" = expense_record."revision_number"
      AND r."status" = 'approved'
  ) THEN
    RAISE EXCEPTION 'Payment requires a posted ledger recognition entry';
  END IF;
  RETURN NEW;
END;
$$;--> statement-breakpoint

CREATE TRIGGER "expense_payments_funding_treatment_guard"
  BEFORE INSERT ON "public"."expense_payments"
  FOR EACH ROW EXECUTE FUNCTION "public"."guard_expense_payment_funding_treatment"();--> statement-breakpoint

CREATE OR REPLACE FUNCTION "public"."assert_expense_payment_journal"()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = pg_catalog, public
AS $$
DECLARE
  debit_total numeric(18,2);
  credit_total numeric(18,2);
BEGIN
  SELECT COALESCE(sum(jel."debit_amount"), 0),
         COALESCE(sum(jel."credit_amount"), 0)
  INTO debit_total, credit_total
  FROM "public"."journal_entries" je
  JOIN "public"."journal_entry_lines" jel
    ON jel."business_id" = je."business_id"
   AND jel."journal_entry_id" = je."id"
  WHERE je."business_id" = NEW."business_id"
    AND je."source_type" = 'expense_payment'
    AND je."source_id" = NEW."id"
    AND jel."source_expense_id" = NEW."expense_id"
    AND je."status" = 'posted';
  IF debit_total <> NEW."amount"
     OR credit_total <> NEW."amount" THEN
    RAISE EXCEPTION 'Expense payment requires a balanced journal entry for its exact amount';
  END IF;
  RETURN NULL;
END;
$$;--> statement-breakpoint

CREATE CONSTRAINT TRIGGER "expense_payments_require_journal_entry"
  AFTER INSERT ON "public"."expense_payments"
  DEFERRABLE INITIALLY DEFERRED
  FOR EACH ROW EXECUTE FUNCTION "public"."assert_expense_payment_journal"();--> statement-breakpoint

CREATE OR REPLACE FUNCTION "public"."assert_expense_payment_reversal_journal"()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = pg_catalog, public
AS $$
DECLARE
  debit_total numeric(18,2);
  credit_total numeric(18,2);
BEGIN
  SELECT COALESCE(sum(jel."debit_amount"), 0),
         COALESCE(sum(jel."credit_amount"), 0)
  INTO debit_total, credit_total
  FROM "public"."journal_entries" je
  JOIN "public"."journal_entry_lines" jel
    ON jel."business_id" = je."business_id"
   AND jel."journal_entry_id" = je."id"
  WHERE je."business_id" = NEW."business_id"
    AND je."source_type" = 'expense_payment_reversal'
    AND je."source_id" = NEW."id"
    AND jel."source_expense_id" = NEW."expense_id"
    AND je."status" = 'posted';
  IF debit_total <> NEW."amount"
     OR credit_total <> NEW."amount" THEN
    RAISE EXCEPTION 'Expense payment reversal requires a balanced compensating entry for its exact amount';
  END IF;
  RETURN NULL;
END;
$$;--> statement-breakpoint

CREATE CONSTRAINT TRIGGER "expense_payment_reversals_require_journal_entry"
  AFTER INSERT ON "public"."expense_payment_reversals"
  DEFERRABLE INITIALLY DEFERRED
  FOR EACH ROW EXECUTE FUNCTION "public"."assert_expense_payment_reversal_journal"();--> statement-breakpoint

CREATE OR REPLACE FUNCTION "public"."guard_expense_payment_reversal_reimbursement_balance"()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = pg_catalog, public
AS $$
DECLARE
  payment_record "public"."expense_payments"%ROWTYPE;
  treatment "public"."expense_funding_treatment";
  payable_account_id uuid;
  original_payable_credit numeric(18,2);
  prior_payable_debit numeric(18,2);
  payable_debit_for_reversal numeric(18,2);
  outstanding_payable numeric(18,2);
BEGIN
  SELECT ep.* INTO payment_record
  FROM "public"."expense_payments" ep
  WHERE ep."id" = NEW."payment_id"
    AND ep."business_id" = NEW."business_id"
    AND ep."expense_id" = NEW."expense_id"
  FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Payment reversal must reference an expense payment';
  END IF;
  IF EXISTS (
    SELECT 1
    FROM "public"."expense_payment_reversals" prior_reversal
    WHERE prior_reversal."business_id" = NEW."business_id"
      AND prior_reversal."payment_id" = NEW."payment_id"
      AND NOT EXISTS (
        SELECT 1
        FROM "public"."journal_entries" prior_entry
        WHERE prior_entry."business_id" = prior_reversal."business_id"
          AND prior_entry."source_type" = 'expense_payment_reversal'
          AND prior_entry."source_id" = prior_reversal."id"
          AND prior_entry."status" = 'posted'
      )
  ) THEN
    RAISE EXCEPTION 'Historical payment reversals without ledger entries must be reconciled first';
  END IF;
  SELECT e."funding_treatment" INTO treatment
  FROM "public"."expenses" e
  WHERE e."id" = NEW."expense_id"
    AND e."business_id" = NEW."business_id";
  IF payment_record."payment_source" <> 'personal_funds'
     OR treatment <> 'personal_funds' THEN
    RETURN NEW;
  END IF;
  SELECT coa."id" INTO payable_account_id
  FROM "public"."chart_of_accounts" coa
  WHERE coa."business_id" = NEW."business_id"
    AND coa."system_key" = 'founder_reimbursement_payable'
    AND coa."account_type" = 'liability'::"public"."ledger_account_type";
  IF payable_account_id IS NULL THEN
    RETURN NEW;
  END IF;
  SELECT COALESCE(sum(jel."credit_amount"), 0)
  INTO original_payable_credit
  FROM "public"."journal_entries" je
  JOIN "public"."journal_entry_lines" jel
    ON jel."business_id" = je."business_id"
   AND jel."journal_entry_id" = je."id"
  WHERE je."business_id" = NEW."business_id"
    AND je."source_type" = 'expense_payment'
    AND je."source_id" = NEW."payment_id"
    AND je."status" = 'posted'
    AND jel."account_id" = payable_account_id
    AND jel."founder_user_id" = payment_record."paid_by_user_id"
    AND jel."source_expense_id" = NEW."expense_id";
  SELECT COALESCE(sum(jel."debit_amount"), 0)
  INTO prior_payable_debit
  FROM "public"."expense_payment_reversals" r
  JOIN "public"."journal_entries" je
    ON je."business_id" = r."business_id"
   AND je."source_type" = 'expense_payment_reversal'
   AND je."source_id" = r."id"
   AND je."status" = 'posted'
  JOIN "public"."journal_entry_lines" jel
    ON jel."business_id" = je."business_id"
   AND jel."journal_entry_id" = je."id"
  WHERE r."business_id" = NEW."business_id"
    AND r."payment_id" = NEW."payment_id"
    AND jel."account_id" = payable_account_id
    AND jel."founder_user_id" = payment_record."paid_by_user_id"
    AND jel."source_expense_id" = NEW."expense_id";
  payable_debit_for_reversal := LEAST(
    NEW."amount",
    GREATEST(original_payable_credit - prior_payable_debit, 0)
  );
  IF payable_debit_for_reversal = 0 THEN
    RETURN NEW;
  END IF;
  SELECT COALESCE(sum(jel."credit_amount" - jel."debit_amount"), 0)
  INTO outstanding_payable
  FROM "public"."journal_entries" je
  JOIN "public"."journal_entry_lines" jel
    ON jel."business_id" = je."business_id"
   AND jel."journal_entry_id" = je."id"
  WHERE je."business_id" = NEW."business_id"
    AND je."status" = 'posted'
    AND jel."source_expense_id" = NEW."expense_id"
    AND jel."founder_user_id" = payment_record."paid_by_user_id"
    AND jel."account_id" = payable_account_id;
  IF outstanding_payable < payable_debit_for_reversal THEN
    RAISE EXCEPTION 'Reverse outstanding reimbursement settlements before reversing this founder payment';
  END IF;
  RETURN NEW;
END;
$$;--> statement-breakpoint

CREATE TRIGGER "expense_payment_reversals_reimbursement_balance_guard"
  BEFORE INSERT ON "public"."expense_payment_reversals"
  FOR EACH ROW EXECUTE FUNCTION "public"."guard_expense_payment_reversal_reimbursement_balance"();--> statement-breakpoint

CREATE OR REPLACE FUNCTION "public"."assert_expense_approval_has_recognition"()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = pg_catalog, public
AS $$
BEGIN
  IF NEW."status" = 'approved'
     AND OLD."status" IS DISTINCT FROM NEW."status"
     AND NEW."funding_treatment" IS NOT NULL
     AND NOT EXISTS (
       SELECT 1
       FROM "public"."expense_approval_rounds" r
       JOIN "public"."journal_entries" je
         ON je."business_id" = r."business_id"
        AND je."source_type" = 'expense_recognition'
        AND je."source_id" = r."id"
        AND je."status" = 'posted'
       WHERE r."business_id" = NEW."business_id"
         AND r."expense_id" = NEW."id"
         AND r."revision_number" = NEW."revision_number"
         AND r."funding_treatment" = NEW."funding_treatment"
         AND r."status" = 'approved'
     ) THEN
    RAISE EXCEPTION 'Approved expenses with funding treatment require a posted recognition entry';
  END IF;
  RETURN NULL;
END;
$$;--> statement-breakpoint

CREATE CONSTRAINT TRIGGER "expenses_approval_requires_recognition_entry"
  AFTER UPDATE ON "public"."expenses"
  DEFERRABLE INITIALLY DEFERRED
  FOR EACH ROW EXECUTE FUNCTION "public"."assert_expense_approval_has_recognition"();--> statement-breakpoint

CREATE OR REPLACE FUNCTION "public"."guard_founder_reimbursement_payment_insert"()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = pg_catalog, public
AS $$
DECLARE
  expense_record "public"."expenses"%ROWTYPE;
  payable_account_id uuid;
  payable_balance numeric(18,2);
  bank_account_id uuid;
BEGIN
  SELECT e.* INTO expense_record
  FROM "public"."expenses" e
  WHERE e."id" = NEW."expense_id"
    AND e."business_id" = NEW."business_id"
  FOR UPDATE;
  IF NOT FOUND
     OR expense_record."status" <> 'approved'
     OR expense_record."funding_treatment" <> 'personal_funds' THEN
    RAISE EXCEPTION 'Reimbursement settlement requires an approved personal-funds expense';
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM "public"."expense_allocations" a
    WHERE a."business_id" = NEW."business_id"
      AND a."expense_id" = NEW."expense_id"
      AND a."expense_revision_number" = expense_record."revision_number"
      AND a."founder_user_id" = NEW."founder_user_id"
  ) THEN
    RAISE EXCEPTION 'Reimbursement founder is not in the approved allocation snapshot';
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM "public"."business_members" bm
    WHERE bm."business_id" = NEW."business_id"
      AND bm."user_id" = NEW."paid_by_user_id"
      AND bm."role" = 'partner'
      AND bm."status" = 'active'
      AND bm."ownership_shares" = 1
  ) THEN
    RAISE EXCEPTION 'Reimbursement actor must be an active one-share founder';
  END IF;
  SELECT coa."id" INTO payable_account_id
  FROM "public"."chart_of_accounts" coa
  WHERE coa."business_id" = NEW."business_id"
    AND coa."system_key" = 'founder_reimbursement_payable'
    AND coa."account_type" = 'liability'::"public"."ledger_account_type"
    AND coa."is_active" = true;
  IF payable_account_id IS NULL THEN
    RAISE EXCEPTION 'An active founder reimbursement payable account is required';
  END IF;
  SELECT COALESCE(sum(jel."credit_amount" - jel."debit_amount"), 0)
  INTO payable_balance
  FROM "public"."journal_entry_lines" jel
  JOIN "public"."journal_entries" je
    ON je."id" = jel."journal_entry_id"
   AND je."business_id" = jel."business_id"
  WHERE jel."business_id" = NEW."business_id"
    AND jel."source_expense_id" = NEW."expense_id"
    AND jel."founder_user_id" = NEW."founder_user_id"
    AND jel."account_id" = payable_account_id
    AND je."status" = 'posted';
  IF payable_balance < NEW."amount" THEN
    RAISE EXCEPTION 'Reimbursement exceeds the outstanding founder payable';
  END IF;
  SELECT fa."ledger_account_id" INTO bank_account_id
  FROM "public"."financial_accounts" fa
  WHERE fa."id" = NEW."financial_account_id"
    AND fa."business_id" = NEW."business_id"
    AND fa."is_active" = true
    AND fa."currency" = 'ETB'
    AND fa."ledger_account_id" IS NOT NULL;
  IF bank_account_id IS NULL OR NOT EXISTS (
    SELECT 1 FROM "public"."chart_of_accounts" coa
    WHERE coa."id" = bank_account_id
      AND coa."business_id" = NEW."business_id"
      AND coa."account_type" = 'asset'::"public"."ledger_account_type"
      AND coa."is_active" = true
  ) THEN
    RAISE EXCEPTION 'Reimbursement account must map to an active ETB asset account';
  END IF;
  RETURN NEW;
END;
$$;--> statement-breakpoint

CREATE TRIGGER "founder_reimbursement_payments_insert_guard"
  BEFORE INSERT ON "public"."founder_reimbursement_payments"
  FOR EACH ROW EXECUTE FUNCTION "public"."guard_founder_reimbursement_payment_insert"();--> statement-breakpoint

CREATE OR REPLACE FUNCTION "public"."prevent_founder_reimbursement_payment_mutation"()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = pg_catalog, public
AS $$
BEGIN
  RAISE EXCEPTION 'Founder reimbursement payments are immutable; append a reversal record instead';
END;
$$;--> statement-breakpoint

CREATE TRIGGER "founder_reimbursement_payments_append_only"
  BEFORE UPDATE OR DELETE ON "public"."founder_reimbursement_payments"
  FOR EACH ROW EXECUTE FUNCTION "public"."prevent_founder_reimbursement_payment_mutation"();--> statement-breakpoint

CREATE OR REPLACE FUNCTION "public"."guard_founder_reimbursement_payment_reversal_insert"()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = pg_catalog, public
AS $$
DECLARE
  payment_record "public"."founder_reimbursement_payments"%ROWTYPE;
  reversed_total numeric(18,2);
BEGIN
  SELECT p.* INTO payment_record
  FROM "public"."founder_reimbursement_payments" p
  WHERE p."id" = NEW."reimbursement_payment_id"
    AND p."business_id" = NEW."business_id"
    AND p."expense_id" = NEW."expense_id"
    AND p."founder_user_id" = NEW."founder_user_id"
  FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Reimbursement reversal must match a payment in the same business, expense, and founder subledger';
  END IF;
  SELECT COALESCE(sum(r."amount"), 0)
  INTO reversed_total
  FROM "public"."founder_reimbursement_payment_reversals" r
  WHERE r."business_id" = NEW."business_id"
    AND r."reimbursement_payment_id" = NEW."reimbursement_payment_id";
  IF NEW."amount" <= 0
     OR reversed_total + NEW."amount" > payment_record."amount" THEN
    RAISE EXCEPTION 'Reimbursement reversal exceeds the unreversed original payment';
  END IF;
  IF NEW."reason" IS NULL OR pg_catalog.btrim(NEW."reason") = '' THEN
    RAISE EXCEPTION 'Reimbursement reversal reason is required';
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM "public"."business_members" bm
    WHERE bm."business_id" = NEW."business_id"
      AND bm."user_id" = NEW."reversed_by_user_id"
      AND bm."role" = 'partner'
      AND bm."status" = 'active'
      AND bm."ownership_shares" = 1
  ) THEN
    RAISE EXCEPTION 'Reimbursement reversal actor must be an active one-share founder';
  END IF;
  RETURN NEW;
END;
$$;--> statement-breakpoint

CREATE TRIGGER "founder_reimbursement_payment_reversals_insert_guard"
  BEFORE INSERT ON "public"."founder_reimbursement_payment_reversals"
  FOR EACH ROW EXECUTE FUNCTION "public"."guard_founder_reimbursement_payment_reversal_insert"();--> statement-breakpoint

CREATE OR REPLACE FUNCTION "public"."prevent_founder_reimbursement_reversal_mutation"()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = pg_catalog, public
AS $$
BEGIN
  RAISE EXCEPTION 'Founder reimbursement payment reversals are append-only';
END;
$$;--> statement-breakpoint

CREATE TRIGGER "founder_reimbursement_payment_reversals_append_only"
  BEFORE UPDATE OR DELETE ON "public"."founder_reimbursement_payment_reversals"
  FOR EACH ROW EXECUTE FUNCTION "public"."prevent_founder_reimbursement_reversal_mutation"();--> statement-breakpoint

CREATE OR REPLACE FUNCTION "public"."assert_founder_reimbursement_payment_journal"()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = pg_catalog, public
AS $$
DECLARE
  debit_total numeric(18,2);
  credit_total numeric(18,2);
BEGIN
  SELECT COALESCE(sum(jel."debit_amount"), 0),
         COALESCE(sum(jel."credit_amount"), 0)
  INTO debit_total, credit_total
  FROM "public"."journal_entries" je
  JOIN "public"."journal_entry_lines" jel
    ON jel."business_id" = je."business_id"
   AND jel."journal_entry_id" = je."id"
  WHERE je."business_id" = NEW."business_id"
    AND je."source_type" = 'founder_reimbursement_payment'
    AND je."source_id" = NEW."id"
    AND jel."source_expense_id" = NEW."expense_id"
    AND je."status" = 'posted';
  IF debit_total <> NEW."amount"
     OR credit_total <> NEW."amount" THEN
    RAISE EXCEPTION 'Founder reimbursement requires a balanced journal entry for its exact amount';
  END IF;
  RETURN NULL;
END;
$$;--> statement-breakpoint

CREATE CONSTRAINT TRIGGER "founder_reimbursement_payments_require_journal_entry"
  AFTER INSERT ON "public"."founder_reimbursement_payments"
  DEFERRABLE INITIALLY DEFERRED
  FOR EACH ROW EXECUTE FUNCTION "public"."assert_founder_reimbursement_payment_journal"();--> statement-breakpoint

CREATE OR REPLACE FUNCTION "public"."assert_founder_reimbursement_reversal_journal"()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = pg_catalog, public
AS $$
DECLARE
  debit_total numeric(18,2);
  credit_total numeric(18,2);
BEGIN
  SELECT COALESCE(sum(jel."debit_amount"), 0),
         COALESCE(sum(jel."credit_amount"), 0)
  INTO debit_total, credit_total
  FROM "public"."journal_entries" je
  JOIN "public"."journal_entry_lines" jel
    ON jel."business_id" = je."business_id"
   AND jel."journal_entry_id" = je."id"
  WHERE je."business_id" = NEW."business_id"
    AND je."source_type" = 'founder_reimbursement_reversal'
    AND je."source_id" = NEW."id"
    AND jel."source_expense_id" = NEW."expense_id"
    AND je."status" = 'posted';
  IF debit_total <> NEW."amount"
     OR credit_total <> NEW."amount" THEN
    RAISE EXCEPTION 'Founder reimbursement reversal requires a balanced compensating entry for its exact amount';
  END IF;
  RETURN NULL;
END;
$$;--> statement-breakpoint

CREATE CONSTRAINT TRIGGER "founder_reimbursement_reversals_require_journal_entry"
  AFTER INSERT ON "public"."founder_reimbursement_payment_reversals"
  DEFERRABLE INITIALLY DEFERRED
  FOR EACH ROW EXECUTE FUNCTION "public"."assert_founder_reimbursement_reversal_journal"();--> statement-breakpoint

ALTER TABLE "public"."expense_allocations" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "public"."founder_reimbursement_payments" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "public"."founder_reimbursement_payment_reversals" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint

CREATE POLICY "expense_allocations_select_finance_viewer"
  ON "public"."expense_allocations"
  FOR SELECT TO authenticated
  USING ("public"."has_business_role"(
    "business_id",
    ARRAY['partner', 'manager', 'accountant']::"public"."member_role"[]
  ));--> statement-breakpoint

CREATE POLICY "founder_reimbursement_payments_select_finance_viewer"
  ON "public"."founder_reimbursement_payments"
  FOR SELECT TO authenticated
  USING ("public"."has_business_role"(
    "business_id",
    ARRAY['partner', 'manager', 'accountant']::"public"."member_role"[]
  ));--> statement-breakpoint

CREATE POLICY "founder_reimbursement_reversals_select_finance_viewer"
  ON "public"."founder_reimbursement_payment_reversals"
  FOR SELECT TO authenticated
  USING ("public"."has_business_role"(
    "business_id",
    ARRAY['partner', 'manager', 'accountant']::"public"."member_role"[]
  ));--> statement-breakpoint