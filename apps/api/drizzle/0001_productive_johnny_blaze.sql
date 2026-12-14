CREATE TABLE "audit_logs" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"business_id" uuid NOT NULL,
	"actor_user_id" uuid,
	"action" text NOT NULL,
	"entity_type" text NOT NULL,
	"entity_id" uuid NOT NULL,
	"old_values" jsonb,
	"new_values" jsonb,
	"metadata" jsonb,
	"request_id" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "business_members" RENAME COLUMN "ownership_percentage" TO "ownership_shares";--> statement-breakpoint
ALTER TABLE "business_members" ALTER COLUMN "ownership_shares" DROP DEFAULT;--> statement-breakpoint
ALTER TABLE "business_members" ALTER COLUMN "ownership_shares" SET DATA TYPE integer USING "ownership_shares"::integer;--> statement-breakpoint
ALTER TABLE "business_members" ALTER COLUMN "ownership_shares" SET DEFAULT 0;--> statement-breakpoint
ALTER TABLE "business_members" DROP CONSTRAINT "business_members_ownership_check";--> statement-breakpoint
ALTER TABLE "audit_logs" ADD CONSTRAINT "audit_logs_business_id_businesses_id_fk" FOREIGN KEY ("business_id") REFERENCES "public"."businesses"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "audit_logs_business_created_idx" ON "audit_logs" USING btree ("business_id","created_at");--> statement-breakpoint
CREATE INDEX "audit_logs_entity_idx" ON "audit_logs" USING btree ("entity_type","entity_id");--> statement-breakpoint
CREATE INDEX "audit_logs_actor_idx" ON "audit_logs" USING btree ("actor_user_id");--> statement-breakpoint
ALTER TABLE "business_members" ADD CONSTRAINT "business_members_ownership_shares_check" CHECK ("business_members"."ownership_shares" >= 0);