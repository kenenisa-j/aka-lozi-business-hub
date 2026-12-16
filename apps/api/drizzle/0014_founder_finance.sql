CREATE TYPE "public"."founder_finance_approval_decision" AS ENUM('pending', 'approved', 'rejected');--> statement-breakpoint
CREATE TYPE "public"."founder_finance_transaction_status" AS ENUM('pending_approval', 'rejected', 'posted', 'reversed');--> statement-breakpoint
CREATE TYPE "public"."founder_finance_transaction_type" AS ENUM('capital_contribution', 'additional_capital_investment', 'founder_loan', 'business_loan_received', 'business_loan_repayment', 'founder_loan_repayment', 'founder_advance', 'founder_advance_repayment', 'founder_withdrawal', 'profit_distribution', 'founder_salary_accrual', 'founder_salary_payment', 'reversal');--> statement-breakpoint
CREATE TABLE "founder_finance_approvals" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"business_id" uuid NOT NULL,
	"transaction_id" uuid NOT NULL,
	"founder_user_id" uuid NOT NULL,
	"decision" "founder_finance_approval_decision" DEFAULT 'pending' NOT NULL,
	"comment" text,
	"decided_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "founder_finance_approvals_decision_timestamp_check" CHECK (("founder_finance_approvals"."decision" = 'pending' AND "founder_finance_approvals"."decided_at" IS NULL) OR ("founder_finance_approvals"."decision" IN ('approved', 'rejected') AND "founder_finance_approvals"."decided_at" IS NOT NULL))
);
--> statement-breakpoint
CREATE TABLE "founder_finance_transactions" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"business_id" uuid NOT NULL,
	"founder_user_id" uuid,
	"related_transaction_id" uuid,
	"financial_account_id" uuid,
	"transaction_type" "founder_finance_transaction_type" NOT NULL,
	"status" "founder_finance_transaction_status" DEFAULT 'pending_approval' NOT NULL,
	"amount" numeric(18, 2) NOT NULL,
	"currency" char(3) DEFAULT 'ETB' NOT NULL,
	"transaction_date" date NOT NULL,
	"description" text NOT NULL,
	"counterparty" text,
	"payment_method" "expense_payment_method",
	"external_reference" text,
	"notes" text,
	"idempotency_key" text NOT NULL,
	"request_hash" text NOT NULL,
	"created_by_user_id" uuid NOT NULL,
	"result_journal_entry_id" uuid,
	"posted_by_user_id" uuid,
	"posted_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "founder_finance_transactions_amount_positive_check" CHECK ("founder_finance_transactions"."amount" > 0),
	CONSTRAINT "founder_finance_transactions_currency_etb_check" CHECK ("founder_finance_transactions"."currency" = 'ETB'),
	CONSTRAINT "founder_finance_transactions_description_nonempty_check" CHECK (length(btrim("founder_finance_transactions"."description")) > 0),
	CONSTRAINT "founder_finance_transactions_idempotency_check" CHECK (length("founder_finance_transactions"."idempotency_key") BETWEEN 1 AND 200 AND "founder_finance_transactions"."request_hash" ~ '^[0-9a-f]{64}$'),
	CONSTRAINT "founder_finance_transactions_founder_required_check" CHECK ("founder_finance_transactions"."transaction_type" IN ('business_loan_received', 'business_loan_repayment', 'reversal') OR "founder_finance_transactions"."founder_user_id" IS NOT NULL),
	CONSTRAINT "founder_finance_transactions_related_required_check" CHECK (("founder_finance_transactions"."transaction_type" IN ('business_loan_repayment', 'founder_loan_repayment', 'founder_advance_repayment', 'founder_salary_payment', 'reversal') AND "founder_finance_transactions"."related_transaction_id" IS NOT NULL) OR ("founder_finance_transactions"."transaction_type" NOT IN ('business_loan_repayment', 'founder_loan_repayment', 'founder_advance_repayment', 'founder_salary_payment', 'reversal') AND "founder_finance_transactions"."related_transaction_id" IS NULL)),
	CONSTRAINT "founder_finance_transactions_account_required_check" CHECK (("founder_finance_transactions"."transaction_type" IN ('founder_salary_accrual', 'reversal') AND "founder_finance_transactions"."financial_account_id" IS NULL AND "founder_finance_transactions"."payment_method" IS NULL) OR ("founder_finance_transactions"."transaction_type" NOT IN ('founder_salary_accrual', 'reversal') AND "founder_finance_transactions"."financial_account_id" IS NOT NULL AND "founder_finance_transactions"."payment_method" IS NOT NULL)),
	CONSTRAINT "founder_finance_transactions_posted_state_check" CHECK (("founder_finance_transactions"."status" = 'pending_approval' AND "founder_finance_transactions"."result_journal_entry_id" IS NULL AND "founder_finance_transactions"."posted_at" IS NULL AND "founder_finance_transactions"."posted_by_user_id" IS NULL) OR ("founder_finance_transactions"."status" = 'rejected' AND "founder_finance_transactions"."result_journal_entry_id" IS NULL AND "founder_finance_transactions"."posted_at" IS NULL AND "founder_finance_transactions"."posted_by_user_id" IS NULL) OR ("founder_finance_transactions"."status" IN ('posted', 'reversed') AND "founder_finance_transactions"."result_journal_entry_id" IS NOT NULL AND "founder_finance_transactions"."posted_at" IS NOT NULL AND "founder_finance_transactions"."posted_by_user_id" IS NOT NULL))
);
--> statement-breakpoint
CREATE UNIQUE INDEX "founder_finance_transactions_id_business_idx" ON "founder_finance_transactions" USING btree ("id","business_id");--> statement-breakpoint
ALTER TABLE "founder_finance_approvals" ADD CONSTRAINT "founder_finance_approvals_business_id_businesses_id_fk" FOREIGN KEY ("business_id") REFERENCES "public"."businesses"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "founder_finance_approvals" ADD CONSTRAINT "founder_finance_approvals_transaction_business_fk" FOREIGN KEY ("transaction_id","business_id") REFERENCES "public"."founder_finance_transactions"("id","business_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "founder_finance_approvals" ADD CONSTRAINT "founder_finance_approvals_founder_business_fk" FOREIGN KEY ("business_id","founder_user_id") REFERENCES "public"."business_members"("business_id","user_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "founder_finance_transactions" ADD CONSTRAINT "founder_finance_transactions_business_id_businesses_id_fk" FOREIGN KEY ("business_id") REFERENCES "public"."businesses"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "founder_finance_transactions" ADD CONSTRAINT "founder_finance_transactions_founder_business_fk" FOREIGN KEY ("business_id","founder_user_id") REFERENCES "public"."business_members"("business_id","user_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "founder_finance_transactions" ADD CONSTRAINT "founder_finance_transactions_related_business_fk" FOREIGN KEY ("related_transaction_id","business_id") REFERENCES "public"."founder_finance_transactions"("id","business_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "founder_finance_transactions" ADD CONSTRAINT "founder_finance_transactions_account_business_fk" FOREIGN KEY ("financial_account_id","business_id") REFERENCES "public"."financial_accounts"("id","business_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "founder_finance_transactions" ADD CONSTRAINT "founder_finance_transactions_journal_business_fk" FOREIGN KEY ("result_journal_entry_id","business_id") REFERENCES "public"."journal_entries"("id","business_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "founder_finance_approvals_transaction_founder_idx" ON "founder_finance_approvals" USING btree ("transaction_id","founder_user_id");--> statement-breakpoint
CREATE UNIQUE INDEX "founder_finance_approvals_id_business_idx" ON "founder_finance_approvals" USING btree ("id","business_id");--> statement-breakpoint
CREATE INDEX "founder_finance_approvals_business_founder_decision_idx" ON "founder_finance_approvals" USING btree ("business_id","founder_user_id","decision");--> statement-breakpoint
CREATE UNIQUE INDEX "founder_finance_transactions_business_idempotency_idx" ON "founder_finance_transactions" USING btree ("business_id","idempotency_key");--> statement-breakpoint
CREATE UNIQUE INDEX "founder_finance_transactions_active_reversal_idx" ON "founder_finance_transactions" USING btree ("business_id","related_transaction_id") WHERE ("founder_finance_transactions"."transaction_type" = 'reversal' AND "founder_finance_transactions"."status" IN ('pending_approval', 'posted'));--> statement-breakpoint
CREATE INDEX "founder_finance_transactions_business_status_date_idx" ON "founder_finance_transactions" USING btree ("business_id","status","transaction_date");--> statement-breakpoint
CREATE INDEX "founder_finance_transactions_business_founder_date_idx" ON "founder_finance_transactions" USING btree ("business_id","founder_user_id","transaction_date");--> statement-breakpoint
ALTER TABLE "public"."founder_finance_transactions" ADD CONSTRAINT "founder_finance_transactions_created_by_auth_users_fk" FOREIGN KEY ("created_by_user_id") REFERENCES "auth"."users"("id") ON DELETE RESTRICT;--> statement-breakpoint
ALTER TABLE "public"."founder_finance_transactions" ADD CONSTRAINT "founder_finance_transactions_posted_by_auth_users_fk" FOREIGN KEY ("posted_by_user_id") REFERENCES "auth"."users"("id") ON DELETE RESTRICT;--> statement-breakpoint
ALTER TABLE "public"."founder_finance_approvals" ADD CONSTRAINT "founder_finance_approvals_founder_auth_users_fk" FOREIGN KEY ("founder_user_id") REFERENCES "auth"."users"("id") ON DELETE RESTRICT;--> statement-breakpoint
INSERT INTO "public"."chart_of_accounts" ("business_id", "account_code", "name", "account_type", "system_key", "is_system_account", "is_active")
SELECT businesses."id", accounts."account_code", accounts."name", accounts."account_type"::"public"."ledger_account_type", accounts."system_key", TRUE, TRUE
FROM "public"."businesses" AS businesses
CROSS JOIN (VALUES
  ('1400', 'Founder advances receivable', 'asset', 'founder_advances_receivable'),
  ('2300', 'Business loans payable', 'liability', 'business_loans_payable'),
  ('2400', 'Founder salaries payable', 'liability', 'founder_salary_payable'),
  ('3200', 'Founder profit distributions', 'equity', 'founder_distributions'),
  ('3300', 'Founder withdrawals', 'equity', 'founder_withdrawals'),
  ('5200', 'Founder salaries', 'expense', 'founder_salary_expense')
) AS accounts("account_code", "name", "account_type", "system_key")
ON CONFLICT DO NOTHING;--> statement-breakpoint
CREATE OR REPLACE FUNCTION "public"."validate_founder_finance_transaction_insert"()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  active_founder_count integer;
  active_share_total integer;
  account_currency character(3);
  account_active boolean;
  source_transaction "public"."founder_finance_transactions"%ROWTYPE;
BEGIN
  IF NEW."status" <> 'pending_approval'
    OR NEW."result_journal_entry_id" IS NOT NULL
    OR NEW."posted_at" IS NOT NULL
    OR NEW."posted_by_user_id" IS NOT NULL THEN
    RAISE EXCEPTION 'Founder finance transactions must begin pending approval';
  END IF;

  PERFORM 1
  FROM "public"."businesses" AS business
  WHERE business."id" = NEW."business_id"
    AND business."status" = 'active'
  FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Active business is required';
  END IF;

  SELECT COUNT(*), COALESCE(SUM(member."ownership_shares"), 0)
  INTO active_founder_count, active_share_total
  FROM "public"."business_members" AS member
  WHERE member."business_id" = NEW."business_id"
    AND member."status" = 'active'
    AND member."role" = 'partner'
    AND member."ownership_shares" = 1;
  IF active_founder_count <> 3 OR active_share_total <> 3
    OR NOT EXISTS (
      SELECT 1
      FROM "public"."business_members" AS creator
      WHERE creator."business_id" = NEW."business_id"
        AND creator."user_id" = NEW."created_by_user_id"
        AND creator."status" = 'active'
        AND creator."role" = 'partner'
        AND creator."ownership_shares" = 1
    ) THEN
    RAISE EXCEPTION 'Founder finance requires three active equal-share founders and a founder creator';
  END IF;

  IF NEW."founder_user_id" IS NOT NULL AND NOT EXISTS (
    SELECT 1
    FROM "public"."business_members" AS founder
    WHERE founder."business_id" = NEW."business_id"
      AND founder."user_id" = NEW."founder_user_id"
      AND founder."status" = 'active'
      AND founder."role" = 'partner'
      AND founder."ownership_shares" = 1
  ) THEN
    RAISE EXCEPTION 'Founder finance subject must be an active equal-share founder';
  END IF;

  IF NEW."financial_account_id" IS NOT NULL THEN
    SELECT account."currency", account."is_active"
    INTO account_currency, account_active
    FROM "public"."financial_accounts" AS account
    WHERE account."id" = NEW."financial_account_id"
      AND account."business_id" = NEW."business_id"
    FOR KEY SHARE;
    IF NOT FOUND OR account_currency <> 'ETB' OR NOT account_active THEN
      RAISE EXCEPTION 'An active ETB financial account belonging to the business is required';
    END IF;
  END IF;

  IF NEW."related_transaction_id" IS NOT NULL THEN
    SELECT source.*
    INTO source_transaction
    FROM "public"."founder_finance_transactions" AS source
    WHERE source."id" = NEW."related_transaction_id"
      AND source."business_id" = NEW."business_id"
    FOR UPDATE;
    IF NOT FOUND OR source_transaction."status" <> 'posted' THEN
      RAISE EXCEPTION 'Related founder finance transaction must be posted in this business';
    END IF;

    IF NEW."transaction_type" = 'business_loan_repayment' THEN
      IF source_transaction."transaction_type" <> 'business_loan_received'
        OR NEW."founder_user_id" IS NOT NULL THEN
        RAISE EXCEPTION 'Business loan repayment must reference a business loan receipt';
      END IF;
    ELSIF NEW."transaction_type" = 'founder_loan_repayment' THEN
      IF source_transaction."transaction_type" <> 'founder_loan'
        OR NEW."founder_user_id" IS DISTINCT FROM source_transaction."founder_user_id" THEN
        RAISE EXCEPTION 'Founder loan repayment must reference the same founder loan';
      END IF;
    ELSIF NEW."transaction_type" = 'founder_advance_repayment' THEN
      IF source_transaction."transaction_type" <> 'founder_advance'
        OR NEW."founder_user_id" IS DISTINCT FROM source_transaction."founder_user_id" THEN
        RAISE EXCEPTION 'Founder advance repayment must reference the same founder advance';
      END IF;
    ELSIF NEW."transaction_type" = 'founder_salary_payment' THEN
      IF source_transaction."transaction_type" <> 'founder_salary_accrual'
        OR NEW."founder_user_id" IS DISTINCT FROM source_transaction."founder_user_id" THEN
        RAISE EXCEPTION 'Founder salary payment must reference the same salary accrual';
      END IF;
    ELSIF NEW."transaction_type" = 'reversal' THEN
      IF source_transaction."transaction_type" = 'reversal'
        OR NEW."amount" <> source_transaction."amount"
        OR NEW."founder_user_id" IS DISTINCT FROM source_transaction."founder_user_id" THEN
        RAISE EXCEPTION 'Founder finance reversal must reference an unreversed transaction for its full amount';
      END IF;
    ELSE
      RAISE EXCEPTION 'This founder finance transaction type cannot reference another transaction';
    END IF;
  END IF;

  RETURN NEW;
END;
$$;--> statement-breakpoint
CREATE OR REPLACE FUNCTION "public"."assert_founder_finance_approval_state"()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  target_transaction_id uuid;
  transaction_status "public"."founder_finance_transaction_status";
  creator_user_id uuid;
  approval_count integer;
  approved_count integer;
  rejected_count integer;
  creator_approval_count integer;
BEGIN
  IF TG_TABLE_NAME = 'founder_finance_transactions' THEN
    target_transaction_id := NEW."id";
  ELSE
    target_transaction_id := NEW."transaction_id";
  END IF;

  SELECT finance_tx."status", finance_tx."created_by_user_id"
  INTO transaction_status, creator_user_id
  FROM "public"."founder_finance_transactions" AS finance_tx
  WHERE finance_tx."id" = target_transaction_id;
  IF NOT FOUND THEN
    RETURN NULL;
  END IF;

  SELECT COUNT(*),
    COUNT(*) FILTER (WHERE approval."decision" = 'approved'),
    COUNT(*) FILTER (WHERE approval."decision" = 'rejected'),
    COUNT(*) FILTER (WHERE approval."founder_user_id" = creator_user_id)
  INTO approval_count, approved_count, rejected_count, creator_approval_count
  FROM "public"."founder_finance_approvals" AS approval
  WHERE approval."transaction_id" = target_transaction_id;

  IF approval_count <> 3 OR creator_approval_count <> 1 THEN
    RAISE EXCEPTION 'Founder finance transaction must retain exactly three founder approvals including its creator';
  END IF;
  IF transaction_status = 'posted' AND approved_count <> 3 THEN
    RAISE EXCEPTION 'Posted founder finance transaction requires all three approvals';
  END IF;
  IF transaction_status = 'rejected' AND rejected_count = 0 THEN
    RAISE EXCEPTION 'Rejected founder finance transaction requires a rejection';
  END IF;
  RETURN NULL;
END;
$$;--> statement-breakpoint
CREATE OR REPLACE FUNCTION "public"."guard_founder_finance_membership_change"()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
BEGIN
  IF TG_OP = 'DELETE' OR ROW(
    NEW."business_id", NEW."user_id", NEW."role",
    NEW."ownership_shares", NEW."status"
  ) IS DISTINCT FROM ROW(
    OLD."business_id", OLD."user_id", OLD."role",
    OLD."ownership_shares", OLD."status"
  ) THEN
    IF EXISTS (
      SELECT 1
      FROM "public"."founder_finance_approvals" AS approval
      JOIN "public"."founder_finance_transactions" AS finance_tx
        ON finance_tx."business_id" = approval."business_id"
       AND finance_tx."id" = approval."transaction_id"
      WHERE approval."business_id" = OLD."business_id"
        AND approval."founder_user_id" = OLD."user_id"
        AND finance_tx."status" = 'pending_approval'
    ) THEN
      RAISE EXCEPTION 'Founder membership cannot change during a pending founder finance approval round';
    END IF;
  END IF;
  IF TG_OP = 'DELETE' THEN
    RETURN OLD;
  END IF;
  RETURN NEW;
END;
$$;--> statement-breakpoint
CREATE OR REPLACE FUNCTION "public"."guard_founder_finance_transaction_update"()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  approved_count integer;
  rejected_count integer;
  related_source "public"."founder_finance_transactions"%ROWTYPE;
  ledger_entry "public"."journal_entries"%ROWTYPE;
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'Founder finance history is append-only';
  END IF;

  IF ROW(
    NEW."id", NEW."business_id", NEW."founder_user_id",
    NEW."related_transaction_id", NEW."financial_account_id",
    NEW."transaction_type", NEW."amount", NEW."currency",
    NEW."transaction_date", NEW."description", NEW."counterparty",
    NEW."payment_method", NEW."external_reference", NEW."notes",
    NEW."idempotency_key", NEW."request_hash", NEW."created_by_user_id",
    NEW."created_at"
  ) IS DISTINCT FROM ROW(
    OLD."id", OLD."business_id", OLD."founder_user_id",
    OLD."related_transaction_id", OLD."financial_account_id",
    OLD."transaction_type", OLD."amount", OLD."currency",
    OLD."transaction_date", OLD."description", OLD."counterparty",
    OLD."payment_method", OLD."external_reference", OLD."notes",
    OLD."idempotency_key", OLD."request_hash", OLD."created_by_user_id",
    OLD."created_at"
  ) THEN
    RAISE EXCEPTION 'Founder finance transaction details are immutable';
  END IF;

  IF NEW."status" = OLD."status" THEN
    IF ROW(NEW."result_journal_entry_id", NEW."posted_by_user_id", NEW."posted_at")
      IS DISTINCT FROM ROW(OLD."result_journal_entry_id", OLD."posted_by_user_id", OLD."posted_at") THEN
      RAISE EXCEPTION 'Founder finance posting details are immutable';
    END IF;
    RETURN NEW;
  END IF;

  IF OLD."status" <> 'pending_approval' THEN
    IF OLD."status" = 'posted' AND NEW."status" = 'reversed' THEN
      IF ROW(NEW."result_journal_entry_id", NEW."posted_by_user_id", NEW."posted_at")
        IS DISTINCT FROM ROW(OLD."result_journal_entry_id", OLD."posted_by_user_id", OLD."posted_at") THEN
        RAISE EXCEPTION 'Reversal cannot rewrite original posting details';
      END IF;
      PERFORM 1
      FROM "public"."founder_finance_transactions" AS reversal_request
      JOIN "public"."journal_entry_reversals" AS reversal
        ON reversal."business_id" = reversal_request."business_id"
       AND reversal."original_entry_id" = OLD."result_journal_entry_id"
       AND reversal."reversal_entry_id" = reversal_request."result_journal_entry_id"
      WHERE reversal_request."business_id" = OLD."business_id"
        AND reversal_request."related_transaction_id" = OLD."id"
        AND reversal_request."transaction_type" = 'reversal'
        AND reversal_request."status" = 'posted';
      IF NOT FOUND THEN
        RAISE EXCEPTION 'A posted compensating journal entry is required to mark a transaction reversed';
      END IF;
      RETURN NEW;
    END IF;
    RAISE EXCEPTION 'Founder finance transaction state transition is not allowed';
  END IF;

  IF NEW."status" = 'rejected' THEN
    SELECT COUNT(*) FILTER (WHERE approval."decision" = 'rejected')
    INTO rejected_count
    FROM "public"."founder_finance_approvals" AS approval
    WHERE approval."business_id" = OLD."business_id"
      AND approval."transaction_id" = OLD."id";
    IF rejected_count = 0
      OR NEW."result_journal_entry_id" IS NOT NULL
      OR NEW."posted_by_user_id" IS NOT NULL
      OR NEW."posted_at" IS NOT NULL THEN
      RAISE EXCEPTION 'Rejected transaction requires a recorded founder rejection';
    END IF;
    RETURN NEW;
  END IF;

  IF NEW."status" <> 'posted' OR NEW."result_journal_entry_id" IS NULL
    OR NEW."posted_by_user_id" IS NULL OR NEW."posted_at" IS NULL THEN
    RAISE EXCEPTION 'Founder finance transaction may only transition to posted with complete posting details';
  END IF;

  SELECT COUNT(*) FILTER (WHERE approval."decision" = 'approved')
  INTO approved_count
  FROM "public"."founder_finance_approvals" AS approval
  WHERE approval."business_id" = OLD."business_id"
    AND approval."transaction_id" = OLD."id";
  IF approved_count <> 3 OR NOT EXISTS (
    SELECT 1
    FROM "public"."founder_finance_approvals" AS approval
    WHERE approval."business_id" = OLD."business_id"
      AND approval."transaction_id" = OLD."id"
      AND approval."founder_user_id" = NEW."posted_by_user_id"
      AND approval."decision" = 'approved'
  ) THEN
    RAISE EXCEPTION 'Posting requires approval by all three founders and the posting actor';
  END IF;

  SELECT entry.*
  INTO ledger_entry
  FROM "public"."journal_entries" AS entry
  WHERE entry."id" = NEW."result_journal_entry_id"
    AND entry."business_id" = NEW."business_id"
    AND entry."status" = 'posted';
  IF NOT FOUND THEN
    RAISE EXCEPTION 'A posted journal entry in this business is required';
  END IF;

  IF NEW."transaction_type" = 'reversal' THEN
    SELECT source.*
    INTO related_source
    FROM "public"."founder_finance_transactions" AS source
    WHERE source."id" = NEW."related_transaction_id"
      AND source."business_id" = NEW."business_id"
      AND source."status" = 'posted'
    FOR UPDATE;
    IF NOT FOUND OR ledger_entry."source_type" <> 'journal_entry_reversal'
      OR NOT EXISTS (
        SELECT 1
        FROM "public"."journal_entry_reversals" AS reversal
        WHERE reversal."business_id" = NEW."business_id"
          AND reversal."original_entry_id" = related_source."result_journal_entry_id"
          AND reversal."reversal_entry_id" = ledger_entry."id"
      ) THEN
      RAISE EXCEPTION 'Reversal posting must compensate the referenced posted transaction';
    END IF;
  ELSE
    IF ledger_entry."source_type" <> 'founder_finance_transaction'
      OR ledger_entry."source_id" <> NEW."id" THEN
      RAISE EXCEPTION 'Founder finance posting must have its matching ledger source';
    END IF;
  END IF;

  IF NEW."transaction_type" IN (
    'business_loan_repayment', 'founder_loan_repayment',
    'founder_advance_repayment', 'founder_salary_payment'
  ) THEN
    SELECT source.*
    INTO related_source
    FROM "public"."founder_finance_transactions" AS source
    WHERE source."id" = NEW."related_transaction_id"
      AND source."business_id" = NEW."business_id"
      AND source."status" = 'posted'
    FOR UPDATE;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'Settlement source must remain posted';
    END IF;
    IF COALESCE((
      SELECT SUM(settlement."amount")
      FROM "public"."founder_finance_transactions" AS settlement
      WHERE settlement."business_id" = NEW."business_id"
        AND settlement."related_transaction_id" = related_source."id"
        AND settlement."transaction_type" = NEW."transaction_type"
        AND settlement."status" = 'posted'
    ), 0) + NEW."amount" > related_source."amount" THEN
      RAISE EXCEPTION 'Settlement exceeds the outstanding founder finance balance';
    END IF;
  END IF;

  RETURN NEW;
END;
$$;--> statement-breakpoint
CREATE OR REPLACE FUNCTION "public"."guard_founder_finance_approval_write"()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'Founder finance approvals are append-only';
  END IF;

  IF TG_OP = 'INSERT' THEN
    IF NEW."decision" <> 'pending' OR NEW."decided_at" IS NOT NULL THEN
      RAISE EXCEPTION 'Founder finance approvals must begin pending';
    END IF;
    IF NOT EXISTS (
      SELECT 1
      FROM "public"."founder_finance_transactions" AS finance_tx
      JOIN "public"."business_members" AS member
        ON member."business_id" = finance_tx."business_id"
       AND member."user_id" = NEW."founder_user_id"
      WHERE finance_tx."id" = NEW."transaction_id"
        AND finance_tx."business_id" = NEW."business_id"
        AND finance_tx."status" = 'pending_approval'
        AND member."status" = 'active'
        AND member."role" = 'partner'
        AND member."ownership_shares" = 1
    ) THEN
      RAISE EXCEPTION 'Approval must belong to an active equal-share founder and pending transaction';
    END IF;
    RETURN NEW;
  END IF;

  IF ROW(
    NEW."id", NEW."business_id", NEW."transaction_id",
    NEW."founder_user_id", NEW."created_at"
  ) IS DISTINCT FROM ROW(
    OLD."id", OLD."business_id", OLD."transaction_id",
    OLD."founder_user_id", OLD."created_at"
  ) THEN
    RAISE EXCEPTION 'Founder finance approval identity is immutable';
  END IF;
  IF OLD."decision" <> 'pending'
    OR NEW."decision" NOT IN ('approved', 'rejected')
    OR NEW."decided_at" IS NULL THEN
    RAISE EXCEPTION 'Founder finance approval decisions cannot be changed';
  END IF;
  RETURN NEW;
END;
$$;--> statement-breakpoint
CREATE TRIGGER "founder_finance_transactions_insert_guard"
BEFORE INSERT ON "public"."founder_finance_transactions"
FOR EACH ROW EXECUTE FUNCTION "public"."validate_founder_finance_transaction_insert"();--> statement-breakpoint
CREATE TRIGGER "founder_finance_transactions_update_guard"
BEFORE UPDATE OR DELETE ON "public"."founder_finance_transactions"
FOR EACH ROW EXECUTE FUNCTION "public"."guard_founder_finance_transaction_update"();--> statement-breakpoint
CREATE TRIGGER "founder_finance_approvals_write_guard"
BEFORE INSERT OR UPDATE OR DELETE ON "public"."founder_finance_approvals"
FOR EACH ROW EXECUTE FUNCTION "public"."guard_founder_finance_approval_write"();--> statement-breakpoint
CREATE CONSTRAINT TRIGGER "founder_finance_transactions_approval_state"
AFTER INSERT OR UPDATE ON "public"."founder_finance_transactions"
DEFERRABLE INITIALLY DEFERRED
FOR EACH ROW EXECUTE FUNCTION "public"."assert_founder_finance_approval_state"();--> statement-breakpoint
CREATE CONSTRAINT TRIGGER "founder_finance_approvals_approval_state"
AFTER INSERT OR UPDATE ON "public"."founder_finance_approvals"
DEFERRABLE INITIALLY DEFERRED
FOR EACH ROW EXECUTE FUNCTION "public"."assert_founder_finance_approval_state"();--> statement-breakpoint
CREATE TRIGGER "business_members_founder_finance_approval_lock"
BEFORE UPDATE OR DELETE ON "public"."business_members"
FOR EACH ROW EXECUTE FUNCTION "public"."guard_founder_finance_membership_change"();--> statement-breakpoint
ALTER TABLE "public"."founder_finance_transactions" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "public"."founder_finance_approvals" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
GRANT SELECT ON "public"."founder_finance_transactions", "public"."founder_finance_approvals" TO authenticated;--> statement-breakpoint
CREATE POLICY "founder_finance_transactions_select_finance_viewer"
ON "public"."founder_finance_transactions"
FOR SELECT TO authenticated
USING ("public"."has_business_role"(
  "business_id",
  ARRAY['partner', 'manager', 'accountant']::"public"."member_role"[]
));--> statement-breakpoint
CREATE POLICY "founder_finance_approvals_select_finance_viewer"
ON "public"."founder_finance_approvals"
FOR SELECT TO authenticated
USING ("public"."has_business_role"(
  "business_id",
  ARRAY['partner', 'manager', 'accountant']::"public"."member_role"[]
));