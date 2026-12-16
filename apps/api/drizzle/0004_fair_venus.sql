CREATE TABLE "expense_categories" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"business_id" uuid NOT NULL,
	"name" text NOT NULL,
	"description" text,
	"is_active" boolean DEFAULT true NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "expense_items" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"business_id" uuid NOT NULL,
	"expense_id" uuid NOT NULL,
	"description" text NOT NULL,
	"quantity" numeric(14, 3) NOT NULL,
	"unit_cost" numeric(18, 2) NOT NULL,
	"total_cost" numeric(18, 2) NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "expense_items_quantity_positive_check" CHECK ("expense_items"."quantity" > 0),
	CONSTRAINT "expense_items_unit_cost_non_negative_check" CHECK ("expense_items"."unit_cost" >= 0),
	CONSTRAINT "expense_items_total_cost_non_negative_check" CHECK ("expense_items"."total_cost" >= 0),
	CONSTRAINT "expense_items_total_matches_check" CHECK ("expense_items"."total_cost" = ROUND("expense_items"."quantity" * "expense_items"."unit_cost", 2))
);
--> statement-breakpoint
CREATE TABLE "expenses" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"business_id" uuid NOT NULL,
	"reference_number" text NOT NULL,
	"description" text NOT NULL,
	"category_id" uuid NOT NULL,
	"amount" numeric(18, 2) NOT NULL,
	"currency" char(3) DEFAULT 'ETB' NOT NULL,
	"expense_date" date NOT NULL,
	"created_by_user_id" uuid NOT NULL,
	"status" "expense_status" DEFAULT 'draft' NOT NULL,
	"revision_number" integer DEFAULT 1 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "expenses_amount_positive_check" CHECK ("expenses"."amount" > 0),
	CONSTRAINT "expenses_revision_positive_check" CHECK ("expenses"."revision_number" >= 1)
);
--> statement-breakpoint
CREATE TABLE "financial_accounts" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"business_id" uuid NOT NULL,
	"name" text NOT NULL,
	"account_type" "financial_account_type" NOT NULL,
	"currency" char(3) DEFAULT 'ETB' NOT NULL,
	"opening_balance" numeric(18, 2) DEFAULT '0.00' NOT NULL,
	"is_active" boolean DEFAULT true NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "financial_accounts_opening_balance_check" CHECK ("financial_accounts"."opening_balance" >= 0)
);
--> statement-breakpoint
CREATE UNIQUE INDEX "expense_categories_business_name_idx" ON "expense_categories" USING btree ("business_id","name");--> statement-breakpoint
CREATE UNIQUE INDEX "expense_categories_id_business_idx" ON "expense_categories" USING btree ("id","business_id");--> statement-breakpoint
CREATE INDEX "expense_categories_business_active_idx" ON "expense_categories" USING btree ("business_id","is_active");--> statement-breakpoint
CREATE INDEX "expense_items_expense_idx" ON "expense_items" USING btree ("expense_id");--> statement-breakpoint
CREATE INDEX "expense_items_business_idx" ON "expense_items" USING btree ("business_id");--> statement-breakpoint
CREATE UNIQUE INDEX "expenses_business_reference_idx" ON "expenses" USING btree ("business_id","reference_number");--> statement-breakpoint
CREATE UNIQUE INDEX "expenses_id_business_idx" ON "expenses" USING btree ("id","business_id");--> statement-breakpoint
CREATE INDEX "expenses_business_status_idx" ON "expenses" USING btree ("business_id","status");--> statement-breakpoint
CREATE INDEX "expenses_business_date_idx" ON "expenses" USING btree ("business_id","expense_date");--> statement-breakpoint
CREATE INDEX "expenses_created_by_idx" ON "expenses" USING btree ("created_by_user_id");--> statement-breakpoint
CREATE UNIQUE INDEX "financial_accounts_business_name_idx" ON "financial_accounts" USING btree ("business_id","name");--> statement-breakpoint
CREATE UNIQUE INDEX "financial_accounts_id_business_idx" ON "financial_accounts" USING btree ("id","business_id");--> statement-breakpoint
CREATE INDEX "financial_accounts_business_active_idx" ON "financial_accounts" USING btree ("business_id","is_active");--> statement-breakpoint
ALTER TABLE "expense_categories" ADD CONSTRAINT "expense_categories_business_id_businesses_id_fk" FOREIGN KEY ("business_id") REFERENCES "public"."businesses"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "expense_items" ADD CONSTRAINT "expense_items_business_id_businesses_id_fk" FOREIGN KEY ("business_id") REFERENCES "public"."businesses"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "expense_items" ADD CONSTRAINT "expense_items_expense_business_fk" FOREIGN KEY ("expense_id","business_id") REFERENCES "public"."expenses"("id","business_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "expenses" ADD CONSTRAINT "expenses_business_id_businesses_id_fk" FOREIGN KEY ("business_id") REFERENCES "public"."businesses"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "expenses" ADD CONSTRAINT "expenses_category_business_fk" FOREIGN KEY ("category_id","business_id") REFERENCES "public"."expense_categories"("id","business_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "financial_accounts" ADD CONSTRAINT "financial_accounts_business_id_businesses_id_fk" FOREIGN KEY ("business_id") REFERENCES "public"."businesses"("id") ON DELETE restrict ON UPDATE no action;