-- Messaging, announcements and notifications. New tables only.
CREATE TABLE IF NOT EXISTS "public"."conversations" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "business_id" uuid NOT NULL,
  "kind" text NOT NULL,
  "title" text,
  "created_by_user_id" uuid NOT NULL,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "last_message_at" timestamp with time zone,
  CONSTRAINT "conversations_kind_check" CHECK ("kind" IN ('direct', 'group')),
  CONSTRAINT "conversations_title_check" CHECK ("title" IS NULL OR length(btrim("title")) BETWEEN 1 AND 120)
);--> statement-breakpoint
ALTER TABLE "public"."conversations"
  ADD CONSTRAINT "conversations_business_id_businesses_id_fk"
  FOREIGN KEY ("business_id") REFERENCES "public"."businesses"("id") ON DELETE RESTRICT ON UPDATE NO ACTION;--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "conversations_id_business_idx" ON "public"."conversations" USING btree ("id", "business_id");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "conversations_business_activity_idx" ON "public"."conversations" USING btree ("business_id", "last_message_at");--> statement-breakpoint

CREATE TABLE IF NOT EXISTS "public"."conversation_participants" (
  "conversation_id" uuid NOT NULL,
  "business_id" uuid NOT NULL,
  "user_id" uuid NOT NULL,
  "joined_at" timestamp with time zone DEFAULT now() NOT NULL,
  "last_read_at" timestamp with time zone,
  CONSTRAINT "conversation_participants_pkey" PRIMARY KEY ("conversation_id", "user_id")
);--> statement-breakpoint
ALTER TABLE "public"."conversation_participants"
  ADD CONSTRAINT "conversation_participants_conversation_fk"
  FOREIGN KEY ("conversation_id", "business_id") REFERENCES "public"."conversations"("id", "business_id") ON DELETE RESTRICT ON UPDATE NO ACTION;--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "conversation_participants_user_idx" ON "public"."conversation_participants" USING btree ("business_id", "user_id");--> statement-breakpoint

CREATE TABLE IF NOT EXISTS "public"."messages" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "business_id" uuid NOT NULL,
  "conversation_id" uuid NOT NULL,
  "sender_user_id" uuid NOT NULL,
  "body" text NOT NULL,
  "client_message_id" uuid NOT NULL,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  CONSTRAINT "messages_body_check" CHECK (length(btrim("body")) BETWEEN 1 AND 4000)
);--> statement-breakpoint
ALTER TABLE "public"."messages"
  ADD CONSTRAINT "messages_conversation_fk"
  FOREIGN KEY ("conversation_id", "business_id") REFERENCES "public"."conversations"("id", "business_id") ON DELETE RESTRICT ON UPDATE NO ACTION;--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "messages_business_client_message_idx" ON "public"."messages" USING btree ("business_id", "client_message_id");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "messages_conversation_created_idx" ON "public"."messages" USING btree ("conversation_id", "created_at");--> statement-breakpoint

CREATE TABLE IF NOT EXISTS "public"."announcements" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "business_id" uuid NOT NULL,
  "title" text NOT NULL,
  "body" text NOT NULL,
  "priority" text DEFAULT 'normal' NOT NULL,
  "author_user_id" uuid NOT NULL,
  "client_request_id" uuid NOT NULL,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL,
  "archived_at" timestamp with time zone,
  CONSTRAINT "announcements_priority_check" CHECK ("priority" IN ('normal', 'important', 'urgent')),
  CONSTRAINT "announcements_title_check" CHECK (length(btrim("title")) BETWEEN 1 AND 200),
  CONSTRAINT "announcements_body_check" CHECK (length(btrim("body")) BETWEEN 1 AND 10000)
);--> statement-breakpoint
ALTER TABLE "public"."announcements"
  ADD CONSTRAINT "announcements_business_id_businesses_id_fk"
  FOREIGN KEY ("business_id") REFERENCES "public"."businesses"("id") ON DELETE RESTRICT ON UPDATE NO ACTION;--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "announcements_id_business_idx" ON "public"."announcements" USING btree ("id", "business_id");--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "announcements_business_client_request_idx" ON "public"."announcements" USING btree ("business_id", "client_request_id");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "announcements_business_created_idx" ON "public"."announcements" USING btree ("business_id", "created_at");--> statement-breakpoint

CREATE TABLE IF NOT EXISTS "public"."announcement_reads" (
  "announcement_id" uuid NOT NULL,
  "business_id" uuid NOT NULL,
  "user_id" uuid NOT NULL,
  "read_at" timestamp with time zone DEFAULT now() NOT NULL,
  CONSTRAINT "announcement_reads_pkey" PRIMARY KEY ("announcement_id", "user_id")
);--> statement-breakpoint
ALTER TABLE "public"."announcement_reads"
  ADD CONSTRAINT "announcement_reads_announcement_fk"
  FOREIGN KEY ("announcement_id", "business_id") REFERENCES "public"."announcements"("id", "business_id") ON DELETE RESTRICT ON UPDATE NO ACTION;--> statement-breakpoint

CREATE TABLE IF NOT EXISTS "public"."notifications" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "business_id" uuid NOT NULL,
  "recipient_user_id" uuid NOT NULL,
  "kind" text NOT NULL,
  "title" text NOT NULL,
  "body" text,
  "link_type" text,
  "link_id" uuid,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "read_at" timestamp with time zone,
  CONSTRAINT "notifications_kind_check" CHECK ("kind" IN ('announcement', 'system'))
);--> statement-breakpoint
ALTER TABLE "public"."notifications"
  ADD CONSTRAINT "notifications_business_id_businesses_id_fk"
  FOREIGN KEY ("business_id") REFERENCES "public"."businesses"("id") ON DELETE RESTRICT ON UPDATE NO ACTION;--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "notifications_recipient_idx" ON "public"."notifications" USING btree ("business_id", "recipient_user_id", "created_at");--> statement-breakpoint

ALTER TABLE "public"."conversations" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "public"."conversation_participants" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "public"."messages" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "public"."announcements" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "public"."announcement_reads" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "public"."notifications" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint

CREATE POLICY "conversation_participants_select_self" ON "public"."conversation_participants"
  FOR SELECT TO authenticated
  USING ("user_id" = auth.uid() AND "public"."is_active_business_member"("business_id"));--> statement-breakpoint
CREATE POLICY "conversations_select_participant" ON "public"."conversations"
  FOR SELECT TO authenticated
  USING (EXISTS (
    SELECT 1 FROM "public"."conversation_participants" p
    WHERE p."conversation_id" = "conversations"."id" AND p."user_id" = auth.uid()
  ) AND "public"."is_active_business_member"("business_id"));--> statement-breakpoint
CREATE POLICY "messages_select_participant" ON "public"."messages"
  FOR SELECT TO authenticated
  USING (EXISTS (
    SELECT 1 FROM "public"."conversation_participants" p
    WHERE p."conversation_id" = "messages"."conversation_id" AND p."user_id" = auth.uid()
  ) AND "public"."is_active_business_member"("business_id"));--> statement-breakpoint
CREATE POLICY "announcements_select_member" ON "public"."announcements"
  FOR SELECT TO authenticated
  USING ("public"."is_active_business_member"("business_id"));--> statement-breakpoint
CREATE POLICY "announcement_reads_select_self" ON "public"."announcement_reads"
  FOR SELECT TO authenticated
  USING ("user_id" = auth.uid() AND "public"."is_active_business_member"("business_id"));--> statement-breakpoint
CREATE POLICY "notifications_select_recipient" ON "public"."notifications"
  FOR SELECT TO authenticated
  USING ("recipient_user_id" = auth.uid() AND "public"."is_active_business_member"("business_id"));
