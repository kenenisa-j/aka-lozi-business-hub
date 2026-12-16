CREATE TYPE "public"."expense_approval_round_status" AS ENUM('pending', 'approved', 'rejected', 'superseded');--> statement-breakpoint
CREATE TABLE "expense_approval_rounds" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"business_id" uuid NOT NULL,
	"expense_id" uuid NOT NULL,
	"revision_number" integer NOT NULL,
	"status" "expense_approval_round_status" DEFAULT 'pending' NOT NULL,
	"submitted_by_user_id" uuid NOT NULL,
	"idempotency_key" text,
	"submitted_at" timestamp with time zone DEFAULT now() NOT NULL,
	"completed_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "expense_approval_rounds_revision_positive_check" CHECK ("expense_approval_rounds"."revision_number" >= 1)
);
--> statement-breakpoint
CREATE TABLE "expense_approvals" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"business_id" uuid NOT NULL,
	"approval_round_id" uuid NOT NULL,
	"expense_id" uuid NOT NULL,
	"expense_revision_number" integer NOT NULL,
	"founder_user_id" uuid NOT NULL,
	"decision" "expense_approval_decision" DEFAULT 'pending' NOT NULL,
	"comment" text,
	"decided_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "expense_approvals_decision_timestamp_check" CHECK (("expense_approvals"."decision" = 'pending' AND "expense_approvals"."decided_at" IS NULL) OR ("expense_approvals"."decision" IN ('approved', 'rejected') AND "expense_approvals"."decided_at" IS NOT NULL))
);
--> statement-breakpoint
CREATE UNIQUE INDEX "expense_approval_rounds_id_business_expense_revision_idx" ON "expense_approval_rounds" USING btree ("id","business_id","expense_id","revision_number");--> statement-breakpoint
CREATE UNIQUE INDEX "expense_approval_rounds_expense_revision_idx" ON "expense_approval_rounds" USING btree ("business_id","expense_id","revision_number");--> statement-breakpoint
CREATE UNIQUE INDEX "expense_approval_rounds_idempotency_idx" ON "expense_approval_rounds" USING btree ("business_id","submitted_by_user_id","idempotency_key");--> statement-breakpoint
CREATE INDEX "expense_approval_rounds_expense_idx" ON "expense_approval_rounds" USING btree ("business_id","expense_id","submitted_at");--> statement-breakpoint
CREATE INDEX "expense_approval_rounds_status_idx" ON "expense_approval_rounds" USING btree ("business_id","status");--> statement-breakpoint
CREATE UNIQUE INDEX "expense_approvals_round_founder_idx" ON "expense_approvals" USING btree ("approval_round_id","founder_user_id");--> statement-breakpoint
CREATE UNIQUE INDEX "expense_approvals_id_business_idx" ON "expense_approvals" USING btree ("id","business_id");--> statement-breakpoint
CREATE INDEX "expense_approvals_founder_decision_idx" ON "expense_approvals" USING btree ("business_id","founder_user_id","decision");--> statement-breakpoint
ALTER TABLE "expense_approval_rounds" ADD CONSTRAINT "expense_approval_rounds_business_id_businesses_id_fk" FOREIGN KEY ("business_id") REFERENCES "public"."businesses"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "expense_approval_rounds" ADD CONSTRAINT "expense_approval_rounds_expense_business_fk" FOREIGN KEY ("expense_id","business_id") REFERENCES "public"."expenses"("id","business_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "expense_approvals" ADD CONSTRAINT "expense_approvals_business_id_businesses_id_fk" FOREIGN KEY ("business_id") REFERENCES "public"."businesses"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "expense_approvals" ADD CONSTRAINT "expense_approvals_round_business_expense_revision_fk" FOREIGN KEY ("approval_round_id","business_id","expense_id","expense_revision_number") REFERENCES "public"."expense_approval_rounds"("id","business_id","expense_id","revision_number") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "expense_approvals" ADD CONSTRAINT "expense_approvals_expense_business_fk" FOREIGN KEY ("expense_id","business_id") REFERENCES "public"."expenses"("id","business_id") ON DELETE restrict ON UPDATE no action;