ALTER TABLE "expense_payment_reversals" ADD COLUMN "idempotency_key" text;--> statement-breakpoint
ALTER TABLE "expense_payment_reversals" ADD COLUMN "request_hash" text;--> statement-breakpoint
ALTER TABLE "expense_payments" ADD COLUMN "request_hash" text;--> statement-breakpoint
CREATE UNIQUE INDEX "expense_payment_reversals_business_idempotency_idx" ON "expense_payment_reversals" USING btree ("business_id","idempotency_key");
--> statement-breakpoint

ALTER TABLE "public"."expense_payments"
  ADD CONSTRAINT "expense_payments_request_hash_check"
  CHECK ("request_hash" IS NULL OR "request_hash" ~ '^[0-9a-f]{64}$');
--> statement-breakpoint

ALTER TABLE "public"."expense_payment_reversals"
  ADD CONSTRAINT "expense_payment_reversals_idempotency_pair_check"
  CHECK (
    ("idempotency_key" IS NULL AND "request_hash" IS NULL)
    OR (
      "idempotency_key" IS NOT NULL
      AND length("idempotency_key") BETWEEN 1 AND 200
      AND "request_hash" IS NOT NULL
      AND "request_hash" ~ '^[0-9a-f]{64}$'
    )
  );
--> statement-breakpoint

CREATE OR REPLACE FUNCTION "public"."prevent_posted_expense_mutation"()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = pg_catalog, public
AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    IF OLD."status" IN ('posted', 'voided') THEN
      RAISE EXCEPTION 'Cannot delete expense % in % status',
        OLD."id", OLD."status";
    END IF;
    RETURN OLD;
  END IF;

  IF OLD."status" IN ('posted', 'voided')
     AND (
       NEW."id" IS DISTINCT FROM OLD."id"
       OR NEW."business_id" IS DISTINCT FROM OLD."business_id"
       OR NEW."reference_number" IS DISTINCT FROM OLD."reference_number"
       OR NEW."description" IS DISTINCT FROM OLD."description"
       OR NEW."category_id" IS DISTINCT FROM OLD."category_id"
       OR NEW."amount" IS DISTINCT FROM OLD."amount"
       OR NEW."currency" IS DISTINCT FROM OLD."currency"
       OR NEW."expense_date" IS DISTINCT FROM OLD."expense_date"
       OR NEW."created_by_user_id" IS DISTINCT FROM OLD."created_by_user_id"
       OR NEW."status" IS DISTINCT FROM OLD."status"
       OR NEW."revision_number" IS DISTINCT FROM OLD."revision_number"
       OR NEW."created_at" IS DISTINCT FROM OLD."created_at"
     ) THEN
    RAISE EXCEPTION 'Cannot modify expense % in % status',
      OLD."id", OLD."status";
  END IF;

  RETURN NEW;
END;
$$;
--> statement-breakpoint

CREATE OR REPLACE FUNCTION "public"."prevent_expense_payment_history_revision"()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = pg_catalog, public
AS $$
BEGIN
  IF (
    NEW."reference_number" IS DISTINCT FROM OLD."reference_number"
    OR NEW."description" IS DISTINCT FROM OLD."description"
    OR NEW."category_id" IS DISTINCT FROM OLD."category_id"
    OR NEW."amount" IS DISTINCT FROM OLD."amount"
    OR NEW."currency" IS DISTINCT FROM OLD."currency"
    OR NEW."expense_date" IS DISTINCT FROM OLD."expense_date"
  ) AND EXISTS (
    SELECT 1
    FROM "public"."expense_payments" ep
    WHERE ep."business_id" = OLD."business_id"
      AND ep."expense_id" = OLD."id"
  ) THEN
    RAISE EXCEPTION 'An expense with payment history cannot be revised; preserve the payment history and create a separately approved adjustment';
  END IF;

  RETURN NEW;
END;
$$;
--> statement-breakpoint

CREATE TRIGGER "expenses_payment_history_revision_guard"
  BEFORE UPDATE ON "public"."expenses"
  FOR EACH ROW EXECUTE FUNCTION "public"."prevent_expense_payment_history_revision"();
--> statement-breakpoint

CREATE OR REPLACE FUNCTION "public"."prevent_expense_posted_lifecycle_transition"()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = pg_catalog, public
AS $$
BEGIN
  IF NEW."status" IS DISTINCT FROM OLD."status"
     AND (OLD."status" = 'posted' OR NEW."status" = 'posted') THEN
    RAISE EXCEPTION 'Expense status is an approval lifecycle state; payment completion cannot post or unpost an expense';
  END IF;
  RETURN NEW;
END;
$$;
--> statement-breakpoint

CREATE TRIGGER "expenses_posted_lifecycle_guard"
  BEFORE UPDATE OF "status" ON "public"."expenses"
  FOR EACH ROW EXECUTE FUNCTION "public"."prevent_expense_posted_lifecycle_transition"();
--> statement-breakpoint

CREATE OR REPLACE FUNCTION "public"."guard_expense_payment_write"()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = pg_catalog, public
AS $$
BEGIN
  RAISE EXCEPTION 'Expense payments are immutable; append a reversal record instead';
END;
$$;
--> statement-breakpoint

CREATE OR REPLACE FUNCTION "public"."guard_expense_payment_insert"()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = pg_catalog, public
AS $$
DECLARE
  expense_status "public"."expense_status";
  expense_currency char(3);
  paid_net numeric(18,2);
BEGIN
  IF NEW."status" <> 'completed' THEN
    RAISE EXCEPTION 'New payments must be created in completed status';
  END IF;
  IF NEW."amount" <= 0 THEN
    RAISE EXCEPTION 'Payment amount must be greater than zero';
  END IF;
  IF NEW."currency" <> 'ETB' THEN
    RAISE EXCEPTION 'Payment currency must be ETB';
  END IF;
  IF NEW."request_hash" IS NULL OR NEW."request_hash" !~ '^[0-9a-f]{64}$' THEN
    RAISE EXCEPTION 'Payment request hash is required';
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
    IF NEW."financial_account_id" IS NULL OR NOT EXISTS (
      SELECT 1
      FROM "public"."financial_accounts" fa
      WHERE fa."id" = NEW."financial_account_id"
        AND fa."business_id" = NEW."business_id"
        AND fa."is_active" = true
        AND fa."currency" = 'ETB'
    ) THEN
      RAISE EXCEPTION 'Company payments require an active ETB financial account belonging to the same business';
    END IF;
  END IF;

  SELECT
    COALESCE((
      SELECT SUM(ep."amount")
      FROM "public"."expense_payments" ep
      WHERE ep."business_id" = NEW."business_id"
        AND ep."expense_id" = NEW."expense_id"
    ), 0)
    -
    COALESCE((
      SELECT SUM(r."amount")
      FROM "public"."expense_payment_reversals" r
      WHERE r."business_id" = NEW."business_id"
        AND r."expense_id" = NEW."expense_id"
    ), 0)
  INTO paid_net;

  IF paid_net + NEW."amount" > (
    SELECT e."amount"
    FROM "public"."expenses" e
    WHERE e."id" = NEW."expense_id"
      AND e."business_id" = NEW."business_id"
  ) THEN
    RAISE EXCEPTION 'Payment would exceed the approved expense amount';
  END IF;

  RETURN NEW;
END;
$$;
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
  next_payment_status "public"."expense_payment_derived_status";
BEGIN
  target_expense_id := NEW."expense_id";
  target_business_id := NEW."business_id";

  SELECT e."amount"
  INTO expense_amount
  FROM "public"."expenses" e
  WHERE e."id" = target_expense_id
    AND e."business_id" = target_business_id;

  SELECT
    COALESCE((
      SELECT SUM(ep."amount")
      FROM "public"."expense_payments" ep
      WHERE ep."business_id" = target_business_id
        AND ep."expense_id" = target_expense_id
    ), 0)
    -
    COALESCE((
      SELECT SUM(r."amount")
      FROM "public"."expense_payment_reversals" r
      WHERE r."business_id" = target_business_id
        AND r."expense_id" = target_expense_id
    ), 0)
  INTO paid_amount;

  IF paid_amount <= 0 THEN
    next_payment_status := 'unpaid';
  ELSIF paid_amount >= expense_amount THEN
    next_payment_status := 'fully_paid';
  ELSE
    next_payment_status := 'partially_paid';
  END IF;

  UPDATE "public"."expenses"
  SET "payment_status" = next_payment_status,
      "updated_at" = pg_catalog.now()
  WHERE "id" = target_expense_id
    AND "business_id" = target_business_id
    AND "payment_status" IS DISTINCT FROM next_payment_status;

  RETURN NEW;
END;
$$;
--> statement-breakpoint

DROP TRIGGER "expense_payments_sync_status" ON "public"."expense_payments";
--> statement-breakpoint

CREATE TRIGGER "expense_payments_sync_status"
  AFTER INSERT ON "public"."expense_payments"
  FOR EACH ROW EXECUTE FUNCTION "public"."sync_expense_payment_status"();
--> statement-breakpoint

CREATE TRIGGER "expense_payment_reversals_sync_status"
  AFTER INSERT ON "public"."expense_payment_reversals"
  FOR EACH ROW EXECUTE FUNCTION "public"."sync_expense_payment_status"();
--> statement-breakpoint

CREATE OR REPLACE FUNCTION "public"."guard_expense_payment_reversal"()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = pg_catalog, public
AS $$
DECLARE
  payment_record "public"."expense_payments"%ROWTYPE;
  expense_status "public"."expense_status";
  reversed_total numeric(18,2);
BEGIN
  IF NEW."amount" <= 0 THEN
    RAISE EXCEPTION 'Reversal amount must be greater than zero';
  END IF;
  IF NEW."reason" IS NULL OR pg_catalog.btrim(NEW."reason") = '' THEN
    RAISE EXCEPTION 'A reversal reason is required';
  END IF;
  IF NEW."idempotency_key" IS NULL
     OR pg_catalog.length(NEW."idempotency_key") NOT BETWEEN 1 AND 200
     OR NEW."request_hash" IS NULL
     OR NEW."request_hash" !~ '^[0-9a-f]{64}$' THEN
    RAISE EXCEPTION 'Reversal idempotency key and request hash are required';
  END IF;

  SELECT e."status"
  INTO expense_status
  FROM "public"."expenses" e
  WHERE e."id" = NEW."expense_id"
    AND e."business_id" = NEW."business_id"
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Reversal expense does not belong to this business';
  END IF;
  IF expense_status NOT IN ('approved', 'posted', 'voided') THEN
    RAISE EXCEPTION 'Payment reversals require an approved or historical expense';
  END IF;

  SELECT ep.*
  INTO payment_record
  FROM "public"."expense_payments" ep
  WHERE ep."id" = NEW."payment_id"
    AND ep."business_id" = NEW."business_id"
    AND ep."expense_id" = NEW."expense_id"
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Reversal must refer to a payment in the same business and expense';
  END IF;

  SELECT COALESCE(SUM(r."amount"), 0)
  INTO reversed_total
  FROM "public"."expense_payment_reversals" r
  WHERE r."business_id" = NEW."business_id"
    AND r."payment_id" = NEW."payment_id";

  IF reversed_total + NEW."amount" > payment_record."amount" THEN
    RAISE EXCEPTION 'Reversal amount exceeds the unreversed payment amount';
  END IF;

  RETURN NEW;
END;
$$;