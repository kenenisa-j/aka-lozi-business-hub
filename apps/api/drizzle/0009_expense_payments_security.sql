-- Custom SQL migration file, put your code below! --
-- Phase 2.4: expense payment security, reversals, and RLS.

ALTER TABLE "public"."expense_payments"
  ADD CONSTRAINT "expense_payments_paid_by_auth_users_fk"
  FOREIGN KEY ("paid_by_user_id") REFERENCES "auth"."users"("id") ON DELETE RESTRICT;
--> statement-breakpoint

ALTER TABLE "public"."expense_payments"
  ADD CONSTRAINT "expense_payments_created_by_auth_users_fk"
  FOREIGN KEY ("created_by_user_id") REFERENCES "auth"."users"("id") ON DELETE RESTRICT;
--> statement-breakpoint

ALTER TABLE "public"."expense_payment_reversals"
  ADD CONSTRAINT "expense_payment_reversals_reversed_by_auth_users_fk"
  FOREIGN KEY ("reversed_by_user_id") REFERENCES "auth"."users"("id") ON DELETE RESTRICT;
--> statement-breakpoint

CREATE OR REPLACE FUNCTION "public"."guard_expense_payment_write"()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = pg_catalog, public
AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'Expense payments are financial history and cannot be deleted';
  END IF;

  IF TG_OP = 'UPDATE' THEN
    IF NEW."id" IS DISTINCT FROM OLD."id"
       OR NEW."business_id" IS DISTINCT FROM OLD."business_id"
       OR NEW."expense_id" IS DISTINCT FROM OLD."expense_id"
       OR NEW."financial_account_id" IS DISTINCT FROM OLD."financial_account_id"
       OR NEW."payment_source" IS DISTINCT FROM OLD."payment_source"
       OR NEW."payment_method" IS DISTINCT FROM OLD."payment_method"
       OR NEW."amount" IS DISTINCT FROM OLD."amount"
       OR NEW."currency" IS DISTINCT FROM OLD."currency"
       OR NEW."paid_by_user_id" IS DISTINCT FROM OLD."paid_by_user_id"
       OR NEW."external_reference" IS DISTINCT FROM OLD."external_reference"
       OR NEW."payment_date" IS DISTINCT FROM OLD."payment_date"
       OR NEW."notes" IS DISTINCT FROM OLD."notes"
       OR NEW."idempotency_key" IS DISTINCT FROM OLD."idempotency_key"
       OR NEW."created_at" IS DISTINCT FROM OLD."created_at"
       OR NEW."created_by_user_id" IS DISTINCT FROM OLD."created_by_user_id"
       OR OLD."status" <> 'completed'
       OR NEW."status" <> 'reversed' THEN
      RAISE EXCEPTION 'Expense payment data is immutable; use a reversal record';
    END IF;
  END IF;
  RETURN NEW;
END;
$$;
--> statement-breakpoint

CREATE TRIGGER "expense_payments_write_guard"
  BEFORE UPDATE OR DELETE ON "public"."expense_payments"
  FOR EACH ROW EXECUTE FUNCTION "public"."guard_expense_payment_write"();
--> statement-breakpoint

CREATE OR REPLACE FUNCTION "public"."guard_expense_payment_insert"()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = pg_catalog, public
AS $$
DECLARE
  expense_status "public"."expense_status";
  expense_currency char(3);
  account_business_id uuid;
BEGIN
  IF NEW."status" <> 'completed' THEN
    RAISE EXCEPTION 'Payments must be created in completed status';
  END IF;
  IF NEW."amount" <= 0 THEN
    RAISE EXCEPTION 'Payment amount must be greater than zero';
  END IF;
  IF NEW."currency" <> 'ETB' THEN
    RAISE EXCEPTION 'Payment currency must be ETB';
  END IF;

  SELECT e."status", e."currency"
  INTO expense_status, expense_currency
  FROM "public"."expenses" e
  WHERE e."id" = NEW."expense_id"
    AND e."business_id" = NEW."business_id"
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Payment expense does not belong to this business';
  END IF;
  IF expense_status <> 'approved' THEN
    RAISE EXCEPTION 'Only approved expenses can receive payments';
  END IF;
  IF expense_currency <> 'ETB' THEN
    RAISE EXCEPTION 'Expense currency must be ETB';
  END IF;

  IF NEW."payment_source" = 'personal_funds' THEN
    IF NEW."financial_account_id" IS NOT NULL THEN
      RAISE EXCEPTION 'Personal-funds payments cannot reference a financial account';
    END IF;
  ELSE
    IF NEW."financial_account_id" IS NULL THEN
      RAISE EXCEPTION 'Company-account payments require a financial account';
    END IF;
    SELECT fa."business_id"
    INTO account_business_id
    FROM "public"."financial_accounts" fa
    WHERE fa."id" = NEW."financial_account_id"
      AND fa."business_id" = NEW."business_id"
      AND fa."is_active" = true
      AND fa."currency" = 'ETB';
    IF NOT FOUND THEN
      RAISE EXCEPTION 'Financial account must be active, ETB, and belong to the payment business';
    END IF;
  END IF;

  IF (
    SELECT COALESCE(SUM(ep."amount"), 0)
    FROM "public"."expense_payments" ep
    WHERE ep."business_id" = NEW."business_id"
      AND ep."expense_id" = NEW."expense_id"
      AND ep."status" = 'completed'
  ) + NEW."amount" >
    (SELECT e."amount" FROM "public"."expenses" e
     WHERE e."id" = NEW."expense_id" AND e."business_id" = NEW."business_id")
  THEN
    RAISE EXCEPTION 'Payment would exceed the approved expense amount';
  END IF;

  RETURN NEW;
END;
$$;
--> statement-breakpoint

CREATE TRIGGER "expense_payments_insert_guard"
  BEFORE INSERT ON "public"."expense_payments"
  FOR EACH ROW EXECUTE FUNCTION "public"."guard_expense_payment_insert"();
--> statement-breakpoint

CREATE OR REPLACE FUNCTION "public"."sync_expense_payment_status"()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = pg_catalog, public
AS $$
DECLARE
  expense_amount numeric(18,2);
  paid_amount numeric(18,2);
  target_expense_id uuid;
  target_business_id uuid;
  next_status "public"."expense_status";
  next_payment_status "public"."expense_payment_derived_status";
BEGIN
  IF TG_OP = 'DELETE' THEN
    target_expense_id := OLD."expense_id";
    target_business_id := OLD."business_id";
  ELSE
    target_expense_id := NEW."expense_id";
    target_business_id := NEW."business_id";
  END IF;

  SELECT e."amount"
  INTO expense_amount
  FROM "public"."expenses" e
  WHERE e."id" = target_expense_id
    AND e."business_id" = target_business_id;

  SELECT COALESCE(SUM(ep."amount"), 0)
  INTO paid_amount
  FROM "public"."expense_payments" ep
  WHERE ep."business_id" = target_business_id
    AND ep."expense_id" = target_expense_id
    AND ep."status" = 'completed';

  IF paid_amount = 0 THEN
    next_payment_status := 'unpaid';
  ELSIF paid_amount >= expense_amount THEN
    next_payment_status := 'fully_paid';
  ELSE
    next_payment_status := 'partially_paid';
  END IF;

  IF paid_amount = 0 THEN
    next_status := 'approved';
  ELSIF paid_amount >= expense_amount THEN
    next_status := 'posted';
  ELSE
    next_status := 'approved';
  END IF;

  UPDATE "public"."expenses"
  SET "payment_status" = next_payment_status,
      "status" = next_status,
      "updated_at" = pg_catalog.now()
  WHERE "id" = target_expense_id
    AND "business_id" = target_business_id;

  RETURN CASE WHEN TG_OP = 'DELETE' THEN OLD ELSE NEW END;
END;
$$;
--> statement-breakpoint

CREATE TRIGGER "expense_payments_sync_status"
  AFTER INSERT OR UPDATE OR DELETE ON "public"."expense_payments"
  FOR EACH ROW EXECUTE FUNCTION "public"."sync_expense_payment_status"();
--> statement-breakpoint

CREATE OR REPLACE FUNCTION "public"."guard_expense_payment_reversal"()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = pg_catalog, public
AS $$
DECLARE
  payment_record "public"."expense_payments"%ROWTYPE;
  reversed_total numeric(18,2);
BEGIN
  IF NEW."amount" <= 0 THEN
    RAISE EXCEPTION 'Reversal amount must be greater than zero';
  END IF;

  SELECT ep.*
  INTO payment_record
  FROM "public"."expense_payments" ep
  WHERE ep."id" = NEW."payment_id"
    AND ep."business_id" = NEW."business_id"
    AND ep."expense_id" = NEW."expense_id"
    AND ep."status" = 'completed'
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Reversal must refer to a completed payment in the same business and expense';
  END IF;

  SELECT COALESCE(SUM(r."amount"), 0)
  INTO reversed_total
  FROM "public"."expense_payment_reversals" r
  WHERE r."business_id" = NEW."business_id"
    AND r."payment_id" = NEW."payment_id";

  IF reversed_total + NEW."amount" <> payment_record."amount" THEN
    RAISE EXCEPTION 'Phase 2.4 supports full payment reversals only';
  END IF;

  UPDATE "public"."expense_payments"
  SET "status" = 'reversed'
  WHERE "id" = NEW."payment_id"
    AND "status" = 'completed';

  RETURN NEW;
END;
$$;
--> statement-breakpoint

CREATE TRIGGER "expense_payment_reversals_insert_guard"
  BEFORE INSERT ON "public"."expense_payment_reversals"
  FOR EACH ROW EXECUTE FUNCTION "public"."guard_expense_payment_reversal"();
--> statement-breakpoint

CREATE OR REPLACE FUNCTION "public"."prevent_expense_payment_reversal_mutation"()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = pg_catalog, public
AS $$
BEGIN
  RAISE EXCEPTION 'Expense payment reversals are append-only';
END;
$$;
--> statement-breakpoint

CREATE TRIGGER "expense_payment_reversals_append_only"
  BEFORE UPDATE OR DELETE ON "public"."expense_payment_reversals"
  FOR EACH ROW EXECUTE FUNCTION "public"."prevent_expense_payment_reversal_mutation"();
--> statement-breakpoint

ALTER TABLE "public"."expense_payments" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "public"."expense_payment_reversals" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint

CREATE POLICY "expense_payments_select_authorized"
  ON "public"."expense_payments"
  FOR SELECT
  TO authenticated
  USING (
    "public"."has_business_role"(
      "business_id",
      ARRAY['partner', 'manager', 'accountant']::"public"."member_role"[]
    )
  );
--> statement-breakpoint

CREATE POLICY "expense_payment_reversals_select_partner"
  ON "public"."expense_payment_reversals"
  FOR SELECT
  TO authenticated
  USING (
    "public"."has_business_role"(
      "business_id",
      ARRAY['partner']::"public"."member_role"[]
    )
  );