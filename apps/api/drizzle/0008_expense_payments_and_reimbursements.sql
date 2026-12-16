CREATE TYPE "public"."expense_payment_derived_status" AS ENUM('unpaid', 'partially_paid', 'fully_paid');--> statement-breakpoint
CREATE TYPE "public"."expense_payment_status" AS ENUM('completed', 'reversed');--> statement-breakpoint
CREATE TABLE "expense_payment_reversals" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"business_id" uuid NOT NULL,
	"payment_id" uuid NOT NULL,
	"expense_id" uuid NOT NULL,
	"amount" numeric(18, 2) NOT NULL,
	"reason" text NOT NULL,
	"reversed_by_user_id" uuid NOT NULL,
	"reversed_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "expense_payment_reversals_amount_positive_check" CHECK ("expense_payment_reversals"."amount" > 0)
);
--> statement-breakpoint
CREATE TABLE "expense_payments" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"business_id" uuid NOT NULL,
	"expense_id" uuid NOT NULL,
	"financial_account_id" uuid,
	"payment_source" "expense_payment_source" NOT NULL,
	"payment_method" "expense_payment_method" NOT NULL,
	"amount" numeric(18, 2) NOT NULL,
	"currency" char(3) DEFAULT 'ETB' NOT NULL,
	"paid_by_user_id" uuid NOT NULL,
	"external_reference" text,
	"payment_date" date NOT NULL,
	"notes" text,
	"status" "expense_payment_status" DEFAULT 'completed' NOT NULL,
	"idempotency_key" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by_user_id" uuid NOT NULL,
	CONSTRAINT "expense_payments_amount_positive_check" CHECK ("expense_payments"."amount" > 0),
	CONSTRAINT "expense_payments_currency_etb_check" CHECK ("expense_payments"."currency" = 'ETB'),
	CONSTRAINT "expense_payments_source_account_check" CHECK (("expense_payments"."payment_source" = 'company_account' AND "expense_payments"."financial_account_id" IS NOT NULL) OR ("expense_payments"."payment_source" = 'personal_funds' AND "expense_payments"."financial_account_id" IS NULL))
);
--> statement-breakpoint
ALTER TABLE "expenses" ADD COLUMN "payment_status" "expense_payment_derived_status" DEFAULT 'unpaid' NOT NULL;--> statement-breakpoint
CREATE UNIQUE INDEX "expense_payment_reversals_id_business_idx" ON "expense_payment_reversals" USING btree ("id","business_id");--> statement-breakpoint
CREATE INDEX "expense_payment_reversals_payment_idx" ON "expense_payment_reversals" USING btree ("business_id","payment_id");--> statement-breakpoint
CREATE UNIQUE INDEX "expense_payments_business_idempotency_idx" ON "expense_payments" USING btree ("business_id","idempotency_key");--> statement-breakpoint
CREATE UNIQUE INDEX "expense_payments_id_business_idx" ON "expense_payments" USING btree ("id","business_id");--> statement-breakpoint
CREATE INDEX "expense_payments_expense_idx" ON "expense_payments" USING btree ("business_id","expense_id","created_at");--> statement-breakpoint
CREATE INDEX "expense_payments_account_idx" ON "expense_payments" USING btree ("business_id","financial_account_id","created_at");--> statement-breakpoint
CREATE INDEX "expense_payments_paid_by_idx" ON "expense_payments" USING btree ("business_id","paid_by_user_id");--> statement-breakpoint
ALTER TABLE "expense_payment_reversals" ADD CONSTRAINT "expense_payment_reversals_business_id_businesses_id_fk" FOREIGN KEY ("business_id") REFERENCES "public"."businesses"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "expense_payment_reversals" ADD CONSTRAINT "expense_payment_reversals_payment_business_fk" FOREIGN KEY ("payment_id","business_id") REFERENCES "public"."expense_payments"("id","business_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "expense_payment_reversals" ADD CONSTRAINT "expense_payment_reversals_expense_business_fk" FOREIGN KEY ("expense_id","business_id") REFERENCES "public"."expenses"("id","business_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "expense_payments" ADD CONSTRAINT "expense_payments_business_id_businesses_id_fk" FOREIGN KEY ("business_id") REFERENCES "public"."businesses"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "expense_payments" ADD CONSTRAINT "expense_payments_expense_business_fk" FOREIGN KEY ("expense_id","business_id") REFERENCES "public"."expenses"("id","business_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "expense_payments" ADD CONSTRAINT "expense_payments_account_business_fk" FOREIGN KEY ("financial_account_id","business_id") REFERENCES "public"."financial_accounts"("id","business_id") ON DELETE restrict ON UPDATE no action;