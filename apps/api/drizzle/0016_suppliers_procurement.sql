CREATE TYPE "public"."procurement_approval_decision" AS ENUM('pending', 'approved', 'rejected');--> statement-breakpoint
CREATE TYPE "public"."procurement_category" AS ENUM('peanuts', 'packaging_materials', 'jars_and_lids', 'labels', 'other_raw_materials', 'production_equipment', 'maintenance_materials', 'other_business_supplies');--> statement-breakpoint
CREATE TYPE "public"."purchase_order_cancellation_status" AS ENUM('pending_approval', 'approved', 'rejected');--> statement-breakpoint
CREATE TYPE "public"."purchase_order_status" AS ENUM('pending_approval', 'approved', 'rejected', 'partially_received', 'received', 'cancelled');--> statement-breakpoint
CREATE TYPE "public"."supplier_address_type" AS ENUM('registered', 'billing', 'delivery');--> statement-breakpoint
CREATE TYPE "public"."supplier_invoice_status" AS ENUM('open', 'partially_paid', 'paid');--> statement-breakpoint
CREATE TYPE "public"."supplier_payment_status" AS ENUM('completed', 'reversed');--> statement-breakpoint
CREATE TYPE "public"."supplier_status" AS ENUM('active', 'inactive', 'archived');--> statement-breakpoint
CREATE TABLE "inventory_items" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"business_id" uuid NOT NULL,
	"item_code" text NOT NULL,
	"name" text NOT NULL,
	"category" "procurement_category" NOT NULL,
	"base_unit" text NOT NULL,
	"is_stock_tracked" boolean DEFAULT true NOT NULL,
	"is_active" boolean DEFAULT true NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "inventory_items_id_business_key" UNIQUE("id","business_id"),
	CONSTRAINT "inventory_items_code_nonempty_check" CHECK (length(btrim("inventory_items"."item_code")) > 0),
	CONSTRAINT "inventory_items_name_nonempty_check" CHECK (length(btrim("inventory_items"."name")) > 0),
	CONSTRAINT "inventory_items_base_unit_nonempty_check" CHECK (length(btrim("inventory_items"."base_unit")) > 0)
);
--> statement-breakpoint
CREATE TABLE "inventory_stock_movements" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"business_id" uuid NOT NULL,
	"inventory_item_id" uuid NOT NULL,
	"source_type" text NOT NULL,
	"source_id" uuid NOT NULL,
	"quantity_delta" numeric(14, 3) NOT NULL,
	"unit" text NOT NULL,
	"idempotency_key" text NOT NULL,
	"created_by_user_id" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "inventory_stock_movements_source_check" CHECK ("inventory_stock_movements"."source_type" = 'supplier_goods_receipt'),
	CONSTRAINT "inventory_stock_movements_quantity_check" CHECK ("inventory_stock_movements"."quantity_delta" > 0 AND length(btrim("inventory_stock_movements"."unit")) > 0)
);
--> statement-breakpoint
CREATE TABLE "purchase_order_approvals" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"business_id" uuid NOT NULL,
	"purchase_order_id" uuid NOT NULL,
	"founder_user_id" uuid NOT NULL,
	"ownership_shares_snapshot" integer NOT NULL,
	"decision" "procurement_approval_decision" DEFAULT 'pending' NOT NULL,
	"comment" text,
	"decided_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "purchase_order_approvals_share_snapshot_check" CHECK ("purchase_order_approvals"."ownership_shares_snapshot" = 1),
	CONSTRAINT "purchase_order_approvals_decision_timestamp_check" CHECK (("purchase_order_approvals"."decision" = 'pending' AND "purchase_order_approvals"."decided_at" IS NULL) OR ("purchase_order_approvals"."decision" IN ('approved', 'rejected') AND "purchase_order_approvals"."decided_at" IS NOT NULL))
);
--> statement-breakpoint
CREATE TABLE "purchase_order_cancellation_approvals" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"business_id" uuid NOT NULL,
	"cancellation_id" uuid NOT NULL,
	"founder_user_id" uuid NOT NULL,
	"decision" "procurement_approval_decision" DEFAULT 'pending' NOT NULL,
	"comment" text,
	"decided_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "purchase_order_cancellation_approvals_timestamp_check" CHECK (("purchase_order_cancellation_approvals"."decision" = 'pending' AND "purchase_order_cancellation_approvals"."decided_at" IS NULL) OR ("purchase_order_cancellation_approvals"."decision" IN ('approved', 'rejected') AND "purchase_order_cancellation_approvals"."decided_at" IS NOT NULL))
);
--> statement-breakpoint
CREATE TABLE "purchase_order_cancellations" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"business_id" uuid NOT NULL,
	"purchase_order_id" uuid NOT NULL,
	"status" "purchase_order_cancellation_status" DEFAULT 'pending_approval' NOT NULL,
	"reason" text NOT NULL,
	"idempotency_key" text NOT NULL,
	"request_hash" text NOT NULL,
	"requested_by_user_id" uuid NOT NULL,
	"approved_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "purchase_order_cancellations_id_business_key" UNIQUE("id","business_id"),
	CONSTRAINT "purchase_order_cancellations_reason_check" CHECK (length(btrim("purchase_order_cancellations"."reason")) > 0),
	CONSTRAINT "purchase_order_cancellations_idempotency_check" CHECK (length("purchase_order_cancellations"."idempotency_key") BETWEEN 1 AND 200 AND "purchase_order_cancellations"."request_hash" ~ '^[0-9a-f]{64}$'),
	CONSTRAINT "purchase_order_cancellations_approved_state_check" CHECK (("purchase_order_cancellations"."status" = 'approved' AND "purchase_order_cancellations"."approved_at" IS NOT NULL) OR ("purchase_order_cancellations"."status" <> 'approved' AND "purchase_order_cancellations"."approved_at" IS NULL))
);
--> statement-breakpoint
CREATE TABLE "purchase_order_items" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"business_id" uuid NOT NULL,
	"purchase_order_id" uuid NOT NULL,
	"line_number" integer NOT NULL,
	"category" "procurement_category" NOT NULL,
	"inventory_item_id" uuid,
	"ledger_account_id" uuid NOT NULL,
	"description" text NOT NULL,
	"quantity" numeric(14, 3) NOT NULL,
	"unit" text NOT NULL,
	"unit_price" numeric(18, 2) NOT NULL,
	"discount_amount" numeric(18, 2) DEFAULT '0.00' NOT NULL,
	"tax_amount" numeric(18, 2) DEFAULT '0.00' NOT NULL,
	"line_total" numeric(18, 2) NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "purchase_order_items_id_business_key" UNIQUE("id","business_id"),
	CONSTRAINT "purchase_order_items_line_number_check" CHECK ("purchase_order_items"."line_number" > 0),
	CONSTRAINT "purchase_order_items_quantity_check" CHECK ("purchase_order_items"."quantity" > 0),
	CONSTRAINT "purchase_order_items_unit_price_check" CHECK ("purchase_order_items"."unit_price" >= 0),
	CONSTRAINT "purchase_order_items_amounts_check" CHECK ("purchase_order_items"."discount_amount" >= 0 AND "purchase_order_items"."tax_amount" >= 0 AND "purchase_order_items"."discount_amount" <= ROUND("purchase_order_items"."quantity" * "purchase_order_items"."unit_price", 2) AND "purchase_order_items"."line_total" > 0 AND "purchase_order_items"."line_total" = ROUND("purchase_order_items"."quantity" * "purchase_order_items"."unit_price", 2) - "purchase_order_items"."discount_amount" + "purchase_order_items"."tax_amount"),
	CONSTRAINT "purchase_order_items_description_check" CHECK (length(btrim("purchase_order_items"."description")) > 0 AND length(btrim("purchase_order_items"."unit")) > 0)
);
--> statement-breakpoint
CREATE TABLE "purchase_orders" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"business_id" uuid NOT NULL,
	"supplier_id" uuid NOT NULL,
	"order_number" text NOT NULL,
	"status" "purchase_order_status" DEFAULT 'pending_approval' NOT NULL,
	"order_date" date NOT NULL,
	"expected_date" date,
	"currency" char(3) DEFAULT 'ETB' NOT NULL,
	"subtotal" numeric(18, 2) NOT NULL,
	"discount_amount" numeric(18, 2) DEFAULT '0.00' NOT NULL,
	"tax_amount" numeric(18, 2) DEFAULT '0.00' NOT NULL,
	"total_amount" numeric(18, 2) NOT NULL,
	"notes" text,
	"idempotency_key" text NOT NULL,
	"request_hash" text NOT NULL,
	"created_by_user_id" uuid NOT NULL,
	"approved_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "purchase_orders_id_business_key" UNIQUE("id","business_id"),
	CONSTRAINT "purchase_orders_currency_etb_check" CHECK ("purchase_orders"."currency" = 'ETB'),
	CONSTRAINT "purchase_orders_amounts_check" CHECK ("purchase_orders"."subtotal" >= 0 AND "purchase_orders"."discount_amount" >= 0 AND "purchase_orders"."tax_amount" >= 0 AND "purchase_orders"."total_amount" > 0 AND "purchase_orders"."discount_amount" <= "purchase_orders"."subtotal" AND "purchase_orders"."total_amount" = "purchase_orders"."subtotal" - "purchase_orders"."discount_amount" + "purchase_orders"."tax_amount"),
	CONSTRAINT "purchase_orders_idempotency_check" CHECK (length("purchase_orders"."idempotency_key") BETWEEN 1 AND 200 AND "purchase_orders"."request_hash" ~ '^[0-9a-f]{64}$'),
	CONSTRAINT "purchase_orders_order_number_nonempty_check" CHECK (length(btrim("purchase_orders"."order_number")) > 0)
);
--> statement-breakpoint
CREATE TABLE "supplier_addresses" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"business_id" uuid NOT NULL,
	"supplier_id" uuid NOT NULL,
	"address_type" "supplier_address_type" NOT NULL,
	"line1" text NOT NULL,
	"line2" text,
	"city" text,
	"region" text,
	"postal_code" text,
	"country" text DEFAULT 'Ethiopia' NOT NULL,
	"is_primary" boolean DEFAULT false NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "supplier_addresses_line1_nonempty_check" CHECK (length(btrim("supplier_addresses"."line1")) > 0)
);
--> statement-breakpoint
CREATE TABLE "supplier_contacts" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"business_id" uuid NOT NULL,
	"supplier_id" uuid NOT NULL,
	"full_name" text NOT NULL,
	"title" text,
	"email" text,
	"phone" text,
	"is_primary" boolean DEFAULT false NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "supplier_contacts_name_nonempty_check" CHECK (length(btrim("supplier_contacts"."full_name")) > 0)
);
--> statement-breakpoint
CREATE TABLE "supplier_documents" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"business_id" uuid NOT NULL,
	"supplier_id" uuid NOT NULL,
	"document_type" text NOT NULL,
	"file_name" text NOT NULL,
	"storage_key" text NOT NULL,
	"content_type" text NOT NULL,
	"file_size_bytes" integer NOT NULL,
	"sha256" text,
	"uploaded_by_user_id" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "supplier_documents_storage_key_check" CHECK (starts_with("supplier_documents"."storage_key", "supplier_documents"."business_id"::text || '/suppliers/' || "supplier_documents"."supplier_id"::text || '/')),
	CONSTRAINT "supplier_documents_size_positive_check" CHECK ("supplier_documents"."file_size_bytes" > 0),
	CONSTRAINT "supplier_documents_sha256_check" CHECK ("supplier_documents"."sha256" IS NULL OR "supplier_documents"."sha256" ~ '^[0-9a-f]{64}$')
);
--> statement-breakpoint
CREATE TABLE "supplier_goods_receipt_items" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"business_id" uuid NOT NULL,
	"receipt_id" uuid NOT NULL,
	"purchase_order_item_id" uuid NOT NULL,
	"inventory_item_id" uuid,
	"quantity_received" numeric(14, 3) NOT NULL,
	"unit" text NOT NULL,
	"recognized_amount" numeric(18, 2) NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "supplier_goods_receipt_items_id_business_key" UNIQUE("id","business_id"),
	CONSTRAINT "supplier_goods_receipt_items_quantity_check" CHECK ("supplier_goods_receipt_items"."quantity_received" > 0),
	CONSTRAINT "supplier_goods_receipt_items_amount_check" CHECK ("supplier_goods_receipt_items"."recognized_amount" >= 0)
);
--> statement-breakpoint
CREATE TABLE "supplier_goods_receipts" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"business_id" uuid NOT NULL,
	"purchase_order_id" uuid NOT NULL,
	"receipt_date" date NOT NULL,
	"idempotency_key" text NOT NULL,
	"request_hash" text NOT NULL,
	"journal_entry_id" uuid NOT NULL,
	"received_by_user_id" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "supplier_goods_receipts_id_business_key" UNIQUE("id","business_id"),
	CONSTRAINT "supplier_goods_receipts_idempotency_check" CHECK (length("supplier_goods_receipts"."idempotency_key") BETWEEN 1 AND 200 AND "supplier_goods_receipts"."request_hash" ~ '^[0-9a-f]{64}$')
);
--> statement-breakpoint
CREATE TABLE "supplier_invoice_items" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"business_id" uuid NOT NULL,
	"invoice_id" uuid NOT NULL,
	"goods_receipt_item_id" uuid NOT NULL,
	"quantity" numeric(14, 3) NOT NULL,
	"unit" text NOT NULL,
	"unit_price" numeric(18, 2) NOT NULL,
	"discount_amount" numeric(18, 2) DEFAULT '0.00' NOT NULL,
	"tax_amount" numeric(18, 2) DEFAULT '0.00' NOT NULL,
	"line_total" numeric(18, 2) NOT NULL,
	"accrued_amount" numeric(18, 2) NOT NULL,
	"ledger_account_id" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "supplier_invoice_items_quantity_check" CHECK ("supplier_invoice_items"."quantity" > 0),
	CONSTRAINT "supplier_invoice_items_unit_price_check" CHECK ("supplier_invoice_items"."unit_price" >= 0),
	CONSTRAINT "supplier_invoice_items_amounts_check" CHECK ("supplier_invoice_items"."discount_amount" >= 0 AND "supplier_invoice_items"."tax_amount" >= 0 AND "supplier_invoice_items"."accrued_amount" >= 0 AND "supplier_invoice_items"."discount_amount" <= ROUND("supplier_invoice_items"."quantity" * "supplier_invoice_items"."unit_price", 2) AND "supplier_invoice_items"."line_total" = ROUND("supplier_invoice_items"."quantity" * "supplier_invoice_items"."unit_price", 2) - "supplier_invoice_items"."discount_amount" + "supplier_invoice_items"."tax_amount"),
	CONSTRAINT "supplier_invoice_items_unit_nonempty_check" CHECK (length(btrim("supplier_invoice_items"."unit")) > 0)
);
--> statement-breakpoint
CREATE TABLE "supplier_invoices" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"business_id" uuid NOT NULL,
	"supplier_id" uuid NOT NULL,
	"purchase_order_id" uuid NOT NULL,
	"invoice_number" text NOT NULL,
	"invoice_date" date NOT NULL,
	"due_date" date,
	"currency" char(3) DEFAULT 'ETB' NOT NULL,
	"subtotal" numeric(18, 2) NOT NULL,
	"discount_amount" numeric(18, 2) DEFAULT '0.00' NOT NULL,
	"tax_amount" numeric(18, 2) DEFAULT '0.00' NOT NULL,
	"total_amount" numeric(18, 2) NOT NULL,
	"status" "supplier_invoice_status" DEFAULT 'open' NOT NULL,
	"idempotency_key" text NOT NULL,
	"request_hash" text NOT NULL,
	"journal_entry_id" uuid NOT NULL,
	"created_by_user_id" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "supplier_invoices_id_business_key" UNIQUE("id","business_id"),
	CONSTRAINT "supplier_invoices_currency_etb_check" CHECK ("supplier_invoices"."currency" = 'ETB'),
	CONSTRAINT "supplier_invoices_amounts_check" CHECK ("supplier_invoices"."subtotal" >= 0 AND "supplier_invoices"."discount_amount" >= 0 AND "supplier_invoices"."tax_amount" >= 0 AND "supplier_invoices"."total_amount" > 0 AND "supplier_invoices"."discount_amount" <= "supplier_invoices"."subtotal" AND "supplier_invoices"."total_amount" = "supplier_invoices"."subtotal" - "supplier_invoices"."discount_amount" + "supplier_invoices"."tax_amount"),
	CONSTRAINT "supplier_invoices_idempotency_check" CHECK (length("supplier_invoices"."idempotency_key") BETWEEN 1 AND 200 AND "supplier_invoices"."request_hash" ~ '^[0-9a-f]{64}$'),
	CONSTRAINT "supplier_invoices_number_nonempty_check" CHECK (length(btrim("supplier_invoices"."invoice_number")) > 0)
);
--> statement-breakpoint
CREATE TABLE "supplier_payment_allocations" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"business_id" uuid NOT NULL,
	"payment_id" uuid NOT NULL,
	"invoice_id" uuid NOT NULL,
	"amount" numeric(18, 2) NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "supplier_payment_allocations_amount_check" CHECK ("supplier_payment_allocations"."amount" > 0)
);
--> statement-breakpoint
CREATE TABLE "supplier_payment_reversals" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"business_id" uuid NOT NULL,
	"payment_id" uuid NOT NULL,
	"reversal_journal_entry_id" uuid NOT NULL,
	"reason" text NOT NULL,
	"idempotency_key" text NOT NULL,
	"request_hash" text NOT NULL,
	"reversed_by_user_id" uuid NOT NULL,
	"reversed_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "supplier_payment_reversals_reason_check" CHECK (length(btrim("supplier_payment_reversals"."reason")) > 0),
	CONSTRAINT "supplier_payment_reversals_idempotency_check" CHECK (length("supplier_payment_reversals"."idempotency_key") BETWEEN 1 AND 200 AND "supplier_payment_reversals"."request_hash" ~ '^[0-9a-f]{64}$')
);
--> statement-breakpoint
CREATE TABLE "supplier_payments" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"business_id" uuid NOT NULL,
	"supplier_id" uuid NOT NULL,
	"financial_account_id" uuid NOT NULL,
	"payment_date" date NOT NULL,
	"payment_method" "expense_payment_method" NOT NULL,
	"amount" numeric(18, 2) NOT NULL,
	"status" "supplier_payment_status" DEFAULT 'completed' NOT NULL,
	"external_reference" text,
	"notes" text,
	"idempotency_key" text NOT NULL,
	"request_hash" text NOT NULL,
	"journal_entry_id" uuid NOT NULL,
	"created_by_user_id" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "supplier_payments_id_business_key" UNIQUE("id","business_id"),
	CONSTRAINT "supplier_payments_amount_positive_check" CHECK ("supplier_payments"."amount" > 0),
	CONSTRAINT "supplier_payments_idempotency_check" CHECK (length("supplier_payments"."idempotency_key") BETWEEN 1 AND 200 AND "supplier_payments"."request_hash" ~ '^[0-9a-f]{64}$')
);
--> statement-breakpoint
CREATE TABLE "suppliers" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"business_id" uuid NOT NULL,
	"name" text NOT NULL,
	"status" "supplier_status" DEFAULT 'active' NOT NULL,
	"registration_number" text,
	"tax_number" text,
	"email" text,
	"phone" text,
	"notes" text,
	"created_by_user_id" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "suppliers_id_business_key" UNIQUE("id","business_id"),
	CONSTRAINT "suppliers_name_nonempty_check" CHECK (length(btrim("suppliers"."name")) > 0)
);
--> statement-breakpoint
ALTER TABLE "inventory_items" ADD CONSTRAINT "inventory_items_business_id_businesses_id_fk" FOREIGN KEY ("business_id") REFERENCES "public"."businesses"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "inventory_stock_movements" ADD CONSTRAINT "inventory_stock_movements_business_id_businesses_id_fk" FOREIGN KEY ("business_id") REFERENCES "public"."businesses"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "inventory_stock_movements" ADD CONSTRAINT "inventory_stock_movements_item_business_fk" FOREIGN KEY ("inventory_item_id","business_id") REFERENCES "public"."inventory_items"("id","business_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "purchase_order_approvals" ADD CONSTRAINT "purchase_order_approvals_business_id_businesses_id_fk" FOREIGN KEY ("business_id") REFERENCES "public"."businesses"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "purchase_order_approvals" ADD CONSTRAINT "purchase_order_approvals_order_business_fk" FOREIGN KEY ("purchase_order_id","business_id") REFERENCES "public"."purchase_orders"("id","business_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "purchase_order_approvals" ADD CONSTRAINT "purchase_order_approvals_founder_business_fk" FOREIGN KEY ("business_id","founder_user_id") REFERENCES "public"."business_members"("business_id","user_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "purchase_order_cancellation_approvals" ADD CONSTRAINT "purchase_order_cancellation_approvals_business_id_businesses_id_fk" FOREIGN KEY ("business_id") REFERENCES "public"."businesses"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "purchase_order_cancellation_approvals" ADD CONSTRAINT "purchase_order_cancellation_approvals_request_business_fk" FOREIGN KEY ("cancellation_id","business_id") REFERENCES "public"."purchase_order_cancellations"("id","business_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "purchase_order_cancellation_approvals" ADD CONSTRAINT "purchase_order_cancellation_approvals_founder_business_fk" FOREIGN KEY ("business_id","founder_user_id") REFERENCES "public"."business_members"("business_id","user_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "purchase_order_cancellations" ADD CONSTRAINT "purchase_order_cancellations_business_id_businesses_id_fk" FOREIGN KEY ("business_id") REFERENCES "public"."businesses"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "purchase_order_cancellations" ADD CONSTRAINT "purchase_order_cancellations_order_business_fk" FOREIGN KEY ("purchase_order_id","business_id") REFERENCES "public"."purchase_orders"("id","business_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "purchase_order_items" ADD CONSTRAINT "purchase_order_items_business_id_businesses_id_fk" FOREIGN KEY ("business_id") REFERENCES "public"."businesses"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "purchase_order_items" ADD CONSTRAINT "purchase_order_items_order_business_fk" FOREIGN KEY ("purchase_order_id","business_id") REFERENCES "public"."purchase_orders"("id","business_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "purchase_order_items" ADD CONSTRAINT "purchase_order_items_inventory_business_fk" FOREIGN KEY ("inventory_item_id","business_id") REFERENCES "public"."inventory_items"("id","business_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "purchase_order_items" ADD CONSTRAINT "purchase_order_items_ledger_business_fk" FOREIGN KEY ("ledger_account_id","business_id") REFERENCES "public"."chart_of_accounts"("id","business_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "purchase_orders" ADD CONSTRAINT "purchase_orders_business_id_businesses_id_fk" FOREIGN KEY ("business_id") REFERENCES "public"."businesses"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "purchase_orders" ADD CONSTRAINT "purchase_orders_supplier_business_fk" FOREIGN KEY ("supplier_id","business_id") REFERENCES "public"."suppliers"("id","business_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "supplier_addresses" ADD CONSTRAINT "supplier_addresses_business_id_businesses_id_fk" FOREIGN KEY ("business_id") REFERENCES "public"."businesses"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "supplier_addresses" ADD CONSTRAINT "supplier_addresses_supplier_business_fk" FOREIGN KEY ("supplier_id","business_id") REFERENCES "public"."suppliers"("id","business_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "supplier_contacts" ADD CONSTRAINT "supplier_contacts_business_id_businesses_id_fk" FOREIGN KEY ("business_id") REFERENCES "public"."businesses"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "supplier_contacts" ADD CONSTRAINT "supplier_contacts_supplier_business_fk" FOREIGN KEY ("supplier_id","business_id") REFERENCES "public"."suppliers"("id","business_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "supplier_documents" ADD CONSTRAINT "supplier_documents_business_id_businesses_id_fk" FOREIGN KEY ("business_id") REFERENCES "public"."businesses"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "supplier_documents" ADD CONSTRAINT "supplier_documents_supplier_business_fk" FOREIGN KEY ("supplier_id","business_id") REFERENCES "public"."suppliers"("id","business_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "supplier_goods_receipt_items" ADD CONSTRAINT "supplier_goods_receipt_items_business_id_businesses_id_fk" FOREIGN KEY ("business_id") REFERENCES "public"."businesses"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "supplier_goods_receipt_items" ADD CONSTRAINT "supplier_goods_receipt_items_receipt_business_fk" FOREIGN KEY ("receipt_id","business_id") REFERENCES "public"."supplier_goods_receipts"("id","business_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "supplier_goods_receipt_items" ADD CONSTRAINT "supplier_goods_receipt_items_order_item_business_fk" FOREIGN KEY ("purchase_order_item_id","business_id") REFERENCES "public"."purchase_order_items"("id","business_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "supplier_goods_receipt_items" ADD CONSTRAINT "supplier_goods_receipt_items_inventory_business_fk" FOREIGN KEY ("inventory_item_id","business_id") REFERENCES "public"."inventory_items"("id","business_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "supplier_goods_receipts" ADD CONSTRAINT "supplier_goods_receipts_business_id_businesses_id_fk" FOREIGN KEY ("business_id") REFERENCES "public"."businesses"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "supplier_goods_receipts" ADD CONSTRAINT "supplier_goods_receipts_order_business_fk" FOREIGN KEY ("purchase_order_id","business_id") REFERENCES "public"."purchase_orders"("id","business_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "supplier_goods_receipts" ADD CONSTRAINT "supplier_goods_receipts_journal_business_fk" FOREIGN KEY ("journal_entry_id","business_id") REFERENCES "public"."journal_entries"("id","business_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "supplier_invoice_items" ADD CONSTRAINT "supplier_invoice_items_business_id_businesses_id_fk" FOREIGN KEY ("business_id") REFERENCES "public"."businesses"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "supplier_invoice_items" ADD CONSTRAINT "supplier_invoice_items_invoice_business_fk" FOREIGN KEY ("invoice_id","business_id") REFERENCES "public"."supplier_invoices"("id","business_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "supplier_invoice_items" ADD CONSTRAINT "supplier_invoice_items_receipt_item_business_fk" FOREIGN KEY ("goods_receipt_item_id","business_id") REFERENCES "public"."supplier_goods_receipt_items"("id","business_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "supplier_invoice_items" ADD CONSTRAINT "supplier_invoice_items_ledger_business_fk" FOREIGN KEY ("ledger_account_id","business_id") REFERENCES "public"."chart_of_accounts"("id","business_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "supplier_invoices" ADD CONSTRAINT "supplier_invoices_business_id_businesses_id_fk" FOREIGN KEY ("business_id") REFERENCES "public"."businesses"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "supplier_invoices" ADD CONSTRAINT "supplier_invoices_supplier_business_fk" FOREIGN KEY ("supplier_id","business_id") REFERENCES "public"."suppliers"("id","business_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "supplier_invoices" ADD CONSTRAINT "supplier_invoices_order_business_fk" FOREIGN KEY ("purchase_order_id","business_id") REFERENCES "public"."purchase_orders"("id","business_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "supplier_invoices" ADD CONSTRAINT "supplier_invoices_journal_business_fk" FOREIGN KEY ("journal_entry_id","business_id") REFERENCES "public"."journal_entries"("id","business_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "supplier_payment_allocations" ADD CONSTRAINT "supplier_payment_allocations_business_id_businesses_id_fk" FOREIGN KEY ("business_id") REFERENCES "public"."businesses"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "supplier_payment_allocations" ADD CONSTRAINT "supplier_payment_allocations_payment_business_fk" FOREIGN KEY ("payment_id","business_id") REFERENCES "public"."supplier_payments"("id","business_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "supplier_payment_allocations" ADD CONSTRAINT "supplier_payment_allocations_invoice_business_fk" FOREIGN KEY ("invoice_id","business_id") REFERENCES "public"."supplier_invoices"("id","business_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "supplier_payment_reversals" ADD CONSTRAINT "supplier_payment_reversals_business_id_businesses_id_fk" FOREIGN KEY ("business_id") REFERENCES "public"."businesses"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "supplier_payment_reversals" ADD CONSTRAINT "supplier_payment_reversals_payment_business_fk" FOREIGN KEY ("payment_id","business_id") REFERENCES "public"."supplier_payments"("id","business_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "supplier_payment_reversals" ADD CONSTRAINT "supplier_payment_reversals_journal_business_fk" FOREIGN KEY ("reversal_journal_entry_id","business_id") REFERENCES "public"."journal_entries"("id","business_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "supplier_payments" ADD CONSTRAINT "supplier_payments_business_id_businesses_id_fk" FOREIGN KEY ("business_id") REFERENCES "public"."businesses"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "supplier_payments" ADD CONSTRAINT "supplier_payments_supplier_business_fk" FOREIGN KEY ("supplier_id","business_id") REFERENCES "public"."suppliers"("id","business_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "supplier_payments" ADD CONSTRAINT "supplier_payments_financial_account_business_fk" FOREIGN KEY ("financial_account_id","business_id") REFERENCES "public"."financial_accounts"("id","business_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "supplier_payments" ADD CONSTRAINT "supplier_payments_journal_business_fk" FOREIGN KEY ("journal_entry_id","business_id") REFERENCES "public"."journal_entries"("id","business_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "suppliers" ADD CONSTRAINT "suppliers_business_id_businesses_id_fk" FOREIGN KEY ("business_id") REFERENCES "public"."businesses"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "inventory_items_business_code_idx" ON "inventory_items" USING btree ("business_id","item_code");--> statement-breakpoint
CREATE INDEX "inventory_items_business_active_idx" ON "inventory_items" USING btree ("business_id","is_active");--> statement-breakpoint
CREATE UNIQUE INDEX "inventory_stock_movements_id_business_idx" ON "inventory_stock_movements" USING btree ("id","business_id");--> statement-breakpoint
CREATE UNIQUE INDEX "inventory_stock_movements_source_idx" ON "inventory_stock_movements" USING btree ("business_id","source_type","source_id");--> statement-breakpoint
CREATE UNIQUE INDEX "inventory_stock_movements_business_idempotency_idx" ON "inventory_stock_movements" USING btree ("business_id","idempotency_key");--> statement-breakpoint
CREATE INDEX "inventory_stock_movements_item_date_idx" ON "inventory_stock_movements" USING btree ("business_id","inventory_item_id","created_at");--> statement-breakpoint
CREATE UNIQUE INDEX "purchase_order_approvals_order_founder_idx" ON "purchase_order_approvals" USING btree ("purchase_order_id","founder_user_id");--> statement-breakpoint
CREATE UNIQUE INDEX "purchase_order_approvals_id_business_idx" ON "purchase_order_approvals" USING btree ("id","business_id");--> statement-breakpoint
CREATE UNIQUE INDEX "purchase_order_cancellation_approvals_founder_idx" ON "purchase_order_cancellation_approvals" USING btree ("cancellation_id","founder_user_id");--> statement-breakpoint
CREATE UNIQUE INDEX "purchase_order_cancellations_order_idx" ON "purchase_order_cancellations" USING btree ("purchase_order_id");--> statement-breakpoint
CREATE UNIQUE INDEX "purchase_order_cancellations_business_idempotency_idx" ON "purchase_order_cancellations" USING btree ("business_id","idempotency_key");--> statement-breakpoint
CREATE UNIQUE INDEX "purchase_order_items_order_line_idx" ON "purchase_order_items" USING btree ("purchase_order_id","line_number");--> statement-breakpoint
CREATE INDEX "purchase_order_items_business_inventory_idx" ON "purchase_order_items" USING btree ("business_id","inventory_item_id");--> statement-breakpoint
CREATE UNIQUE INDEX "purchase_orders_business_order_number_idx" ON "purchase_orders" USING btree ("business_id","order_number");--> statement-breakpoint
CREATE UNIQUE INDEX "purchase_orders_business_idempotency_idx" ON "purchase_orders" USING btree ("business_id","idempotency_key");--> statement-breakpoint
CREATE INDEX "purchase_orders_supplier_date_idx" ON "purchase_orders" USING btree ("business_id","supplier_id","order_date");--> statement-breakpoint
CREATE INDEX "purchase_orders_business_status_date_idx" ON "purchase_orders" USING btree ("business_id","status","order_date");--> statement-breakpoint
CREATE UNIQUE INDEX "supplier_addresses_id_business_idx" ON "supplier_addresses" USING btree ("id","business_id");--> statement-breakpoint
CREATE INDEX "supplier_addresses_supplier_idx" ON "supplier_addresses" USING btree ("business_id","supplier_id");--> statement-breakpoint
CREATE UNIQUE INDEX "supplier_contacts_id_business_idx" ON "supplier_contacts" USING btree ("id","business_id");--> statement-breakpoint
CREATE INDEX "supplier_contacts_supplier_idx" ON "supplier_contacts" USING btree ("business_id","supplier_id");--> statement-breakpoint
CREATE UNIQUE INDEX "supplier_documents_id_business_idx" ON "supplier_documents" USING btree ("id","business_id");--> statement-breakpoint
CREATE UNIQUE INDEX "supplier_documents_business_storage_key_idx" ON "supplier_documents" USING btree ("business_id","storage_key");--> statement-breakpoint
CREATE INDEX "supplier_documents_supplier_idx" ON "supplier_documents" USING btree ("business_id","supplier_id");--> statement-breakpoint
CREATE INDEX "supplier_goods_receipt_items_order_item_idx" ON "supplier_goods_receipt_items" USING btree ("business_id","purchase_order_item_id");--> statement-breakpoint
CREATE UNIQUE INDEX "supplier_goods_receipts_business_idempotency_idx" ON "supplier_goods_receipts" USING btree ("business_id","idempotency_key");--> statement-breakpoint
CREATE UNIQUE INDEX "supplier_goods_receipts_journal_business_idx" ON "supplier_goods_receipts" USING btree ("journal_entry_id","business_id");--> statement-breakpoint
CREATE INDEX "supplier_goods_receipts_order_date_idx" ON "supplier_goods_receipts" USING btree ("business_id","purchase_order_id","receipt_date");--> statement-breakpoint
CREATE UNIQUE INDEX "supplier_invoice_items_id_business_idx" ON "supplier_invoice_items" USING btree ("id","business_id");--> statement-breakpoint
CREATE UNIQUE INDEX "supplier_invoice_items_invoice_receipt_item_idx" ON "supplier_invoice_items" USING btree ("invoice_id","goods_receipt_item_id");--> statement-breakpoint
CREATE INDEX "supplier_invoice_items_receipt_item_idx" ON "supplier_invoice_items" USING btree ("business_id","goods_receipt_item_id");--> statement-breakpoint
CREATE UNIQUE INDEX "supplier_invoices_business_supplier_number_idx" ON "supplier_invoices" USING btree ("business_id","supplier_id","invoice_number");--> statement-breakpoint
CREATE UNIQUE INDEX "supplier_invoices_business_idempotency_idx" ON "supplier_invoices" USING btree ("business_id","idempotency_key");--> statement-breakpoint
CREATE UNIQUE INDEX "supplier_invoices_journal_business_idx" ON "supplier_invoices" USING btree ("journal_entry_id","business_id");--> statement-breakpoint
CREATE INDEX "supplier_invoices_supplier_date_idx" ON "supplier_invoices" USING btree ("business_id","supplier_id","invoice_date");--> statement-breakpoint
CREATE UNIQUE INDEX "supplier_payment_allocations_id_business_idx" ON "supplier_payment_allocations" USING btree ("id","business_id");--> statement-breakpoint
CREATE UNIQUE INDEX "supplier_payment_allocations_payment_invoice_idx" ON "supplier_payment_allocations" USING btree ("payment_id","invoice_id");--> statement-breakpoint
CREATE INDEX "supplier_payment_allocations_invoice_idx" ON "supplier_payment_allocations" USING btree ("business_id","invoice_id");--> statement-breakpoint
CREATE UNIQUE INDEX "supplier_payment_reversals_id_business_idx" ON "supplier_payment_reversals" USING btree ("id","business_id");--> statement-breakpoint
CREATE UNIQUE INDEX "supplier_payment_reversals_payment_idx" ON "supplier_payment_reversals" USING btree ("payment_id","business_id");--> statement-breakpoint
CREATE UNIQUE INDEX "supplier_payment_reversals_business_idempotency_idx" ON "supplier_payment_reversals" USING btree ("business_id","idempotency_key");--> statement-breakpoint
CREATE UNIQUE INDEX "supplier_payments_business_idempotency_idx" ON "supplier_payments" USING btree ("business_id","idempotency_key");--> statement-breakpoint
CREATE UNIQUE INDEX "supplier_payments_journal_business_idx" ON "supplier_payments" USING btree ("journal_entry_id","business_id");--> statement-breakpoint
CREATE INDEX "supplier_payments_supplier_date_idx" ON "supplier_payments" USING btree ("business_id","supplier_id","payment_date");--> statement-breakpoint
CREATE UNIQUE INDEX "suppliers_business_name_idx" ON "suppliers" USING btree ("business_id",lower(btrim("name")));--> statement-breakpoint
CREATE INDEX "suppliers_business_status_idx" ON "suppliers" USING btree ("business_id","status");--> statement-breakpoint
SET LOCAL row_security = off;--> statement-breakpoint
INSERT INTO "public"."chart_of_accounts" (
  "business_id",
  "account_code",
  "name",
  "account_type",
  "system_key",
  "is_system_account",
  "is_active"
)
SELECT
  business."id",
  '2060',
  'Goods received not invoiced',
  'liability'::"public"."ledger_account_type",
  'goods_received_not_invoiced',
  TRUE,
  TRUE
FROM "public"."businesses" AS business
ON CONFLICT DO NOTHING;--> statement-breakpoint
DO $$
BEGIN
  IF EXISTS (
    SELECT 1
      FROM "public"."businesses" AS business
      LEFT JOIN "public"."chart_of_accounts" AS account
        ON account."business_id" = business."id"
       AND account."system_key" = 'goods_received_not_invoiced'
       AND account."account_type" = 'liability'::"public"."ledger_account_type"
       AND account."is_system_account"
       AND account."is_active"
     WHERE account."id" IS NULL
  ) THEN
    RAISE EXCEPTION 'Goods-received-not-invoiced system accounts are missing or incorrectly configured';
  END IF;
END;
$$;--> statement-breakpoint
INSERT INTO "public"."role_permissions" ("role", "permission_key")
VALUES
  ('partner', 'procurement.view'),
  ('partner', 'procurement.manage'),
  ('manager', 'procurement.view'),
  ('manager', 'procurement.manage'),
  ('accountant', 'procurement.view'),
  ('accountant', 'procurement.manage'),
  ('staff', 'procurement.view')
ON CONFLICT ("role", "permission_key") DO NOTHING;--> statement-breakpoint

CREATE OR REPLACE FUNCTION public.procurement_can_view(p_business_id uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
  SELECT EXISTS (
    SELECT 1
    FROM public.business_members AS member
    JOIN public.role_permissions AS permission
      ON permission.role = member.role
     AND permission.permission_key = 'procurement.view'
    WHERE member.business_id = p_business_id
      AND member.user_id = auth.uid()
      AND member.status = 'active'
  );
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.procurement_can_view(uuid) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.procurement_can_view(uuid) TO authenticated;--> statement-breakpoint

CREATE OR REPLACE FUNCTION public.procurement_set_updated_at()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public, pg_temp
AS $$
BEGIN
  NEW.updated_at := now();
  RETURN NEW;
END;
$$;--> statement-breakpoint
CREATE TRIGGER "suppliers_set_updated_at"
BEFORE UPDATE ON "public"."suppliers"
FOR EACH ROW EXECUTE FUNCTION public.procurement_set_updated_at();--> statement-breakpoint
CREATE TRIGGER "supplier_contacts_set_updated_at"
BEFORE UPDATE ON "public"."supplier_contacts"
FOR EACH ROW EXECUTE FUNCTION public.procurement_set_updated_at();--> statement-breakpoint
CREATE TRIGGER "supplier_addresses_set_updated_at"
BEFORE UPDATE ON "public"."supplier_addresses"
FOR EACH ROW EXECUTE FUNCTION public.procurement_set_updated_at();--> statement-breakpoint
CREATE TRIGGER "inventory_items_set_updated_at"
BEFORE UPDATE ON "public"."inventory_items"
FOR EACH ROW EXECUTE FUNCTION public.procurement_set_updated_at();--> statement-breakpoint
CREATE TRIGGER "purchase_orders_set_updated_at"
BEFORE UPDATE ON "public"."purchase_orders"
FOR EACH ROW EXECUTE FUNCTION public.procurement_set_updated_at();--> statement-breakpoint

CREATE OR REPLACE FUNCTION public.procurement_immutable_history()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public, pg_temp
AS $$
BEGIN
  RAISE EXCEPTION '% is immutable; append a correction or reversal instead', TG_TABLE_NAME;
END;
$$;--> statement-breakpoint
CREATE TRIGGER "supplier_documents_append_only"
BEFORE UPDATE OR DELETE ON "public"."supplier_documents"
FOR EACH ROW EXECUTE FUNCTION public.procurement_immutable_history();--> statement-breakpoint
CREATE TRIGGER "supplier_goods_receipts_append_only"
BEFORE UPDATE OR DELETE ON "public"."supplier_goods_receipts"
FOR EACH ROW EXECUTE FUNCTION public.procurement_immutable_history();--> statement-breakpoint
CREATE TRIGGER "supplier_goods_receipt_items_append_only"
BEFORE UPDATE OR DELETE ON "public"."supplier_goods_receipt_items"
FOR EACH ROW EXECUTE FUNCTION public.procurement_immutable_history();--> statement-breakpoint
CREATE TRIGGER "inventory_stock_movements_append_only"
BEFORE UPDATE OR DELETE ON "public"."inventory_stock_movements"
FOR EACH ROW EXECUTE FUNCTION public.procurement_immutable_history();--> statement-breakpoint
CREATE TRIGGER "supplier_invoice_items_append_only"
BEFORE UPDATE OR DELETE ON "public"."supplier_invoice_items"
FOR EACH ROW EXECUTE FUNCTION public.procurement_immutable_history();--> statement-breakpoint
CREATE TRIGGER "supplier_payment_allocations_append_only"
BEFORE UPDATE OR DELETE ON "public"."supplier_payment_allocations"
FOR EACH ROW EXECUTE FUNCTION public.procurement_immutable_history();--> statement-breakpoint
CREATE TRIGGER "supplier_payment_reversals_append_only"
BEFORE UPDATE OR DELETE ON "public"."supplier_payment_reversals"
FOR EACH ROW EXECUTE FUNCTION public.procurement_immutable_history();--> statement-breakpoint

CREATE OR REPLACE FUNCTION public.purchase_order_items_write_guard()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public, pg_temp
AS $$
DECLARE
  parent_status public.purchase_order_status;
BEGIN
  IF TG_OP <> 'INSERT' THEN
    RAISE EXCEPTION 'Purchase order line history is immutable';
  END IF;
  SELECT purchase_order.status
    INTO parent_status
    FROM public.purchase_orders AS purchase_order
   WHERE purchase_order.id = NEW.purchase_order_id
     AND purchase_order.business_id = NEW.business_id
   FOR UPDATE;
  IF parent_status IS DISTINCT FROM 'pending_approval' THEN
    RAISE EXCEPTION 'Purchase order lines can only be added before approval';
  END IF;
  IF EXISTS (
    SELECT 1
      FROM public.purchase_order_approvals AS approval
     WHERE approval.purchase_order_id = NEW.purchase_order_id
       AND approval.business_id = NEW.business_id
  ) THEN
    RAISE EXCEPTION 'Purchase order lines are frozen once approvals are created';
  END IF;
  RETURN NEW;
END;
$$;--> statement-breakpoint
CREATE TRIGGER "purchase_order_items_write_guard"
BEFORE INSERT OR UPDATE OR DELETE ON "public"."purchase_order_items"
FOR EACH ROW EXECUTE FUNCTION public.purchase_order_items_write_guard();--> statement-breakpoint

CREATE OR REPLACE FUNCTION public.purchase_order_approvals_write_guard()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public, pg_temp
AS $$
DECLARE
  parent_status public.purchase_order_status;
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'Purchase order approval history cannot be deleted';
  END IF;
  IF TG_OP = 'INSERT' THEN
    SELECT purchase_order.status
      INTO parent_status
      FROM public.purchase_orders AS purchase_order
     WHERE purchase_order.id = NEW.purchase_order_id
       AND purchase_order.business_id = NEW.business_id
     FOR UPDATE;
    IF parent_status IS DISTINCT FROM 'pending_approval'
       OR NEW.decision <> 'pending'
       OR NEW.decided_at IS NOT NULL
       OR NOT EXISTS (
         SELECT 1
           FROM public.business_members AS member
          WHERE member.business_id = NEW.business_id
            AND member.user_id = NEW.founder_user_id
            AND member.role = 'partner'
            AND member.status = 'active'
            AND member.ownership_shares = NEW.ownership_shares_snapshot
            AND NEW.ownership_shares_snapshot = 1
       ) THEN
      RAISE EXCEPTION 'Invalid purchase order approval snapshot';
    END IF;
    RETURN NEW;
  END IF;
  IF OLD.decision <> 'pending'
     OR NEW.decision NOT IN ('approved', 'rejected')
     OR NEW.decided_at IS NULL
     OR (to_jsonb(NEW) - ARRAY['decision', 'comment', 'decided_at'])
        IS DISTINCT FROM
        (to_jsonb(OLD) - ARRAY['decision', 'comment', 'decided_at']) THEN
    RAISE EXCEPTION 'Purchase order approvals can be decided only once';
  END IF;
  RETURN NEW;
END;
$$;--> statement-breakpoint
CREATE TRIGGER "purchase_order_approvals_write_guard"
BEFORE INSERT OR UPDATE OR DELETE ON "public"."purchase_order_approvals"
FOR EACH ROW EXECUTE FUNCTION public.purchase_order_approvals_write_guard();--> statement-breakpoint

CREATE OR REPLACE FUNCTION public.purchase_orders_write_guard()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public, pg_temp
AS $$
DECLARE
  approved_count integer;
  rejected_count integer;
  ordered_count integer;
  received_count integer;
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'Purchase order history cannot be deleted';
  END IF;
  IF TG_OP = 'INSERT' THEN
    IF NEW.status <> 'pending_approval' OR NEW.approved_at IS NOT NULL THEN
      RAISE EXCEPTION 'Purchase orders must begin in pending approval';
    END IF;
    RETURN NEW;
  END IF;
  IF (to_jsonb(NEW) - ARRAY['status', 'approved_at', 'updated_at'])
     IS DISTINCT FROM
     (to_jsonb(OLD) - ARRAY['status', 'approved_at', 'updated_at']) THEN
    RAISE EXCEPTION 'Purchase order terms are immutable after creation';
  END IF;
  IF NEW.status = OLD.status THEN
    IF NEW.approved_at IS DISTINCT FROM OLD.approved_at THEN
      RAISE EXCEPTION 'Approval timestamp cannot change without a status transition';
    END IF;
    RETURN NEW;
  END IF;
  IF OLD.status = 'pending_approval' AND NEW.status IN ('approved', 'rejected') THEN
    SELECT
      COUNT(*) FILTER (WHERE approval.decision = 'approved'),
      COUNT(*) FILTER (WHERE approval.decision = 'rejected')
      INTO approved_count, rejected_count
      FROM public.purchase_order_approvals AS approval
     WHERE approval.purchase_order_id = NEW.id
       AND approval.business_id = NEW.business_id;
    IF NEW.status = 'approved' AND approved_count <> 3 THEN
      RAISE EXCEPTION 'All three founder approvals are required';
    END IF;
    IF NEW.status = 'rejected' AND rejected_count = 0 THEN
      RAISE EXCEPTION 'A purchase order can be rejected only after a founder rejects it';
    END IF;
    IF NEW.status = 'approved' AND NEW.approved_at IS NULL THEN
      RAISE EXCEPTION 'Approved purchase orders require an approval timestamp';
    END IF;
    IF NEW.status = 'rejected' AND NEW.approved_at IS NOT NULL THEN
      RAISE EXCEPTION 'Rejected purchase orders cannot have an approval timestamp';
    END IF;
    RETURN NEW;
  END IF;
  IF OLD.status IN ('approved', 'partially_received')
     AND NEW.status IN ('partially_received', 'received', 'cancelled') THEN
    IF NEW.status = 'cancelled' THEN
      IF NOT EXISTS (
        SELECT 1
          FROM public.purchase_order_cancellations AS cancellation
         WHERE cancellation.purchase_order_id = NEW.id
           AND cancellation.business_id = NEW.business_id
           AND cancellation.status = 'approved'
      ) THEN
        RAISE EXCEPTION 'Purchase order cancellation requires unanimous approval';
      END IF;
    ELSE
      SELECT COUNT(*)
        INTO ordered_count
        FROM public.purchase_order_items AS item
       WHERE item.purchase_order_id = NEW.id
         AND item.business_id = NEW.business_id;
      SELECT COUNT(*)
        INTO received_count
        FROM (
          SELECT item.id
            FROM public.purchase_order_items AS item
            LEFT JOIN public.supplier_goods_receipt_items AS received
              ON received.purchase_order_item_id = item.id
             AND received.business_id = item.business_id
           WHERE item.purchase_order_id = NEW.id
             AND item.business_id = NEW.business_id
           GROUP BY item.id, item.quantity
          HAVING COALESCE(SUM(received.quantity_received), 0) = item.quantity
        ) AS fully_received;
      IF NEW.status = 'received' AND (ordered_count = 0 OR received_count <> ordered_count) THEN
        RAISE EXCEPTION 'Purchase order cannot be marked received until all ordered quantities arrive';
      END IF;
      IF NEW.status = 'partially_received' AND received_count = ordered_count THEN
        RAISE EXCEPTION 'Fully received purchase orders must use received status';
      END IF;
    END IF;
    RETURN NEW;
  END IF;
  RAISE EXCEPTION 'Invalid purchase order status transition from % to %', OLD.status, NEW.status;
END;
$$;--> statement-breakpoint
CREATE TRIGGER "purchase_orders_write_guard"
BEFORE INSERT OR UPDATE OR DELETE ON "public"."purchase_orders"
FOR EACH ROW EXECUTE FUNCTION public.purchase_orders_write_guard();--> statement-breakpoint

CREATE OR REPLACE FUNCTION public.supplier_goods_receipts_insert_guard()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public, pg_temp
AS $$
BEGIN
  IF NOT EXISTS (
    SELECT 1
      FROM public.purchase_orders AS purchase_order
     WHERE purchase_order.id = NEW.purchase_order_id
       AND purchase_order.business_id = NEW.business_id
       AND purchase_order.status IN ('approved', 'partially_received')
  ) THEN
    RAISE EXCEPTION 'Goods can only be received against an approved purchase order';
  END IF;
  IF NOT EXISTS (
    SELECT 1
      FROM public.journal_entries AS entry
     WHERE entry.id = NEW.journal_entry_id
       AND entry.business_id = NEW.business_id
       AND entry.status = 'posted'
       AND entry.source_type = 'supplier_goods_receipt'
       AND entry.source_id = NEW.id
  ) THEN
    RAISE EXCEPTION 'Goods receipt requires its posted journal entry';
  END IF;
  RETURN NEW;
END;
$$;--> statement-breakpoint
CREATE TRIGGER "supplier_goods_receipts_insert_guard"
BEFORE INSERT ON "public"."supplier_goods_receipts"
FOR EACH ROW EXECUTE FUNCTION public.supplier_goods_receipts_insert_guard();--> statement-breakpoint

CREATE OR REPLACE FUNCTION public.supplier_goods_receipt_items_insert_guard()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public, pg_temp
AS $$
DECLARE
  order_item public.purchase_order_items%ROWTYPE;
  receipt_order_id uuid;
  prior_quantity numeric(14, 3);
BEGIN
  SELECT purchase_order.id
    INTO receipt_order_id
    FROM public.supplier_goods_receipts AS receipt
    JOIN public.purchase_orders AS purchase_order
      ON purchase_order.id = receipt.purchase_order_id
     AND purchase_order.business_id = receipt.business_id
   WHERE receipt.id = NEW.receipt_id
     AND receipt.business_id = NEW.business_id
   FOR UPDATE OF purchase_order;
  SELECT *
    INTO order_item
    FROM public.purchase_order_items AS item
   WHERE item.id = NEW.purchase_order_item_id
     AND item.business_id = NEW.business_id
   FOR UPDATE;
  IF order_item.id IS NULL OR receipt_order_id IS DISTINCT FROM order_item.purchase_order_id THEN
    RAISE EXCEPTION 'Goods receipt line must belong to its purchase order';
  END IF;
  IF order_item.inventory_item_id IS DISTINCT FROM NEW.inventory_item_id
     OR order_item.unit <> NEW.unit THEN
    RAISE EXCEPTION 'Goods receipt item inventory mapping and unit must match the order';
  END IF;
  SELECT COALESCE(SUM(item.quantity_received), 0)
    INTO prior_quantity
    FROM public.supplier_goods_receipt_items AS item
   WHERE item.business_id = NEW.business_id
     AND item.purchase_order_item_id = NEW.purchase_order_item_id;
  IF prior_quantity + NEW.quantity_received > order_item.quantity THEN
    RAISE EXCEPTION 'Goods receipt exceeds the outstanding purchase order quantity';
  END IF;
  RETURN NEW;
END;
$$;--> statement-breakpoint
CREATE TRIGGER "supplier_goods_receipt_items_insert_guard"
BEFORE INSERT ON "public"."supplier_goods_receipt_items"
FOR EACH ROW EXECUTE FUNCTION public.supplier_goods_receipt_items_insert_guard();--> statement-breakpoint

CREATE OR REPLACE FUNCTION public.inventory_stock_movements_insert_guard()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public, pg_temp
AS $$
BEGIN
  IF NOT EXISTS (
    SELECT 1
      FROM public.supplier_goods_receipt_items AS item
     WHERE item.id = NEW.source_id
       AND item.business_id = NEW.business_id
       AND item.inventory_item_id = NEW.inventory_item_id
       AND item.quantity_received = NEW.quantity_delta
       AND item.unit = NEW.unit
  ) THEN
    RAISE EXCEPTION 'Stock receipt movement must match an immutable goods receipt line';
  END IF;
  RETURN NEW;
END;
$$;--> statement-breakpoint
CREATE TRIGGER "inventory_stock_movements_insert_guard"
BEFORE INSERT ON "public"."inventory_stock_movements"
FOR EACH ROW EXECUTE FUNCTION public.inventory_stock_movements_insert_guard();--> statement-breakpoint

CREATE OR REPLACE FUNCTION public.supplier_invoices_write_guard()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public, pg_temp
AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'Supplier invoice history cannot be deleted';
  END IF;
  IF TG_OP = 'INSERT' THEN
    IF NOT EXISTS (
      SELECT 1
        FROM public.journal_entries AS entry
       WHERE entry.id = NEW.journal_entry_id
         AND entry.business_id = NEW.business_id
         AND entry.status = 'posted'
         AND entry.source_type = 'supplier_invoice'
         AND entry.source_id = NEW.id
    ) THEN
      RAISE EXCEPTION 'Supplier invoice requires its posted journal entry';
    END IF;
    IF NOT EXISTS (
      SELECT 1
        FROM public.purchase_orders AS purchase_order
       WHERE purchase_order.id = NEW.purchase_order_id
         AND purchase_order.business_id = NEW.business_id
         AND purchase_order.supplier_id = NEW.supplier_id
         AND (
           purchase_order.status IN ('approved', 'partially_received', 'received')
           OR (
             purchase_order.status = 'cancelled'
             AND EXISTS (
               SELECT 1
                 FROM public.supplier_goods_receipts AS receipt
                WHERE receipt.purchase_order_id = purchase_order.id
                  AND receipt.business_id = purchase_order.business_id
             )
           )
         )
    ) THEN
      RAISE EXCEPTION 'Supplier invoice must belong to an approved order for the same supplier';
    END IF;
    RETURN NEW;
  END IF;
  IF (to_jsonb(NEW) - 'status') IS DISTINCT FROM (to_jsonb(OLD) - 'status') THEN
    RAISE EXCEPTION 'Posted supplier invoice terms are immutable';
  END IF;
  IF NEW.status NOT IN ('open', 'partially_paid', 'paid') THEN
    RAISE EXCEPTION 'Invalid supplier invoice status';
  END IF;
  RETURN NEW;
END;
$$;--> statement-breakpoint
CREATE TRIGGER "supplier_invoices_write_guard"
BEFORE INSERT OR UPDATE OR DELETE ON "public"."supplier_invoices"
FOR EACH ROW EXECUTE FUNCTION public.supplier_invoices_write_guard();--> statement-breakpoint

CREATE OR REPLACE FUNCTION public.supplier_invoice_items_insert_guard()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public, pg_temp
AS $$
DECLARE
  receipt_item public.supplier_goods_receipt_items%ROWTYPE;
  expected_order_id uuid;
  expected_account_id uuid;
  prior_quantity numeric(14, 3);
  prior_accrued_amount numeric(18, 2);
BEGIN
  SELECT item.*
    INTO receipt_item
    FROM public.supplier_goods_receipt_items AS item
   WHERE item.id = NEW.goods_receipt_item_id
     AND item.business_id = NEW.business_id
   FOR UPDATE;
  IF receipt_item.id IS NULL OR receipt_item.unit <> NEW.unit THEN
    RAISE EXCEPTION 'Supplier invoice line must match a received item and unit';
  END IF;
  SELECT receipt.purchase_order_id, order_item.ledger_account_id
    INTO expected_order_id, expected_account_id
    FROM public.supplier_goods_receipts AS receipt
    JOIN public.purchase_order_items AS order_item
      ON order_item.id = receipt_item.purchase_order_item_id
     AND order_item.business_id = receipt_item.business_id
   WHERE receipt.id = receipt_item.receipt_id
     AND receipt.business_id = NEW.business_id;
  IF NOT EXISTS (
    SELECT 1
      FROM public.supplier_invoices AS invoice
     WHERE invoice.id = NEW.invoice_id
       AND invoice.business_id = NEW.business_id
       AND invoice.purchase_order_id = expected_order_id
  ) OR expected_account_id IS DISTINCT FROM NEW.ledger_account_id THEN
    RAISE EXCEPTION 'Supplier invoice item references a different order or ledger account';
  END IF;
  SELECT COALESCE(SUM(item.quantity), 0)
    INTO prior_quantity
    FROM public.supplier_invoice_items AS item
   WHERE item.business_id = NEW.business_id
     AND item.goods_receipt_item_id = NEW.goods_receipt_item_id;
  SELECT COALESCE(SUM(item.accrued_amount), 0)
    INTO prior_accrued_amount
    FROM public.supplier_invoice_items AS item
   WHERE item.business_id = NEW.business_id
     AND item.goods_receipt_item_id = NEW.goods_receipt_item_id;
  IF prior_quantity + NEW.quantity > receipt_item.quantity_received
     OR prior_accrued_amount + NEW.accrued_amount > receipt_item.recognized_amount THEN
    RAISE EXCEPTION 'Supplier invoice quantity exceeds uninvoiced goods received';
  END IF;
  RETURN NEW;
END;
$$;--> statement-breakpoint
CREATE TRIGGER "supplier_invoice_items_insert_guard"
BEFORE INSERT ON "public"."supplier_invoice_items"
FOR EACH ROW EXECUTE FUNCTION public.supplier_invoice_items_insert_guard();--> statement-breakpoint

CREATE OR REPLACE FUNCTION public.supplier_payments_write_guard()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public, pg_temp
AS $$
DECLARE
  journal_debit numeric(18, 2);
  journal_credit numeric(18, 2);
  payable_debit numeric(18, 2);
  mapped_cash_credit numeric(18, 2);
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'Supplier payment history cannot be deleted';
  END IF;
  IF TG_OP = 'INSERT' THEN
    IF NOT EXISTS (
      SELECT 1
        FROM public.journal_entries AS entry
       WHERE entry.id = NEW.journal_entry_id
         AND entry.business_id = NEW.business_id
         AND entry.status = 'posted'
         AND entry.source_type = 'supplier_payment'
         AND entry.source_id = NEW.id
    ) THEN
      RAISE EXCEPTION 'Supplier payment requires its posted journal entry';
    END IF;
    SELECT
      COALESCE(SUM(line.debit_amount), 0),
      COALESCE(SUM(line.credit_amount), 0),
      COALESCE(SUM(line.debit_amount) FILTER (WHERE account.system_key = 'accounts_payable'), 0),
      COALESCE(SUM(line.credit_amount) FILTER (
        WHERE financial_account.id = NEW.financial_account_id
      ), 0)
      INTO journal_debit, journal_credit, payable_debit, mapped_cash_credit
      FROM public.journal_entry_lines AS line
      JOIN public.chart_of_accounts AS account
        ON account.id = line.account_id
       AND account.business_id = line.business_id
      LEFT JOIN public.financial_accounts AS financial_account
        ON financial_account.ledger_account_id = line.account_id
       AND financial_account.business_id = line.business_id
       AND financial_account.id = NEW.financial_account_id
     WHERE line.journal_entry_id = NEW.journal_entry_id
       AND line.business_id = NEW.business_id;
    IF journal_debit <> NEW.amount
       OR journal_credit <> NEW.amount
       OR payable_debit <> NEW.amount
       OR mapped_cash_credit <> NEW.amount THEN
      RAISE EXCEPTION 'Supplier payment journal must debit accounts payable and credit its mapped financial account';
    END IF;
    RETURN NEW;
  END IF;
  IF (to_jsonb(NEW) - 'status') IS DISTINCT FROM (to_jsonb(OLD) - 'status')
     OR OLD.status <> 'completed'
     OR NEW.status <> 'reversed'
     OR NOT EXISTS (
       SELECT 1
         FROM public.supplier_payment_reversals AS reversal
        WHERE reversal.payment_id = OLD.id
          AND reversal.business_id = OLD.business_id
     ) THEN
    RAISE EXCEPTION 'Supplier payment can only be reversed through an appended reversal record';
  END IF;
  RETURN NEW;
END;
$$;--> statement-breakpoint
CREATE TRIGGER "supplier_payments_write_guard"
BEFORE INSERT OR UPDATE OR DELETE ON "public"."supplier_payments"
FOR EACH ROW EXECUTE FUNCTION public.supplier_payments_write_guard();--> statement-breakpoint

CREATE OR REPLACE FUNCTION public.supplier_payment_allocations_insert_guard()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public, pg_temp
AS $$
DECLARE
  payment public.supplier_payments%ROWTYPE;
  invoice public.supplier_invoices%ROWTYPE;
  allocated_to_invoice numeric(18, 2);
  allocated_to_payment numeric(18, 2);
BEGIN
  SELECT * INTO payment
    FROM public.supplier_payments AS item
   WHERE item.id = NEW.payment_id
     AND item.business_id = NEW.business_id
   FOR UPDATE;
  SELECT * INTO invoice
    FROM public.supplier_invoices AS item
   WHERE item.id = NEW.invoice_id
     AND item.business_id = NEW.business_id
   FOR UPDATE;
  IF payment.id IS NULL OR invoice.id IS NULL
     OR payment.supplier_id <> invoice.supplier_id
     OR payment.status <> 'completed' THEN
    RAISE EXCEPTION 'Supplier payment allocation must reference an open invoice for the same supplier';
  END IF;
  SELECT COALESCE(SUM(allocation.amount), 0)
    INTO allocated_to_invoice
    FROM public.supplier_payment_allocations AS allocation
    JOIN public.supplier_payments AS allocated_payment
      ON allocated_payment.id = allocation.payment_id
     AND allocated_payment.business_id = allocation.business_id
   WHERE allocation.invoice_id = NEW.invoice_id
     AND allocation.business_id = NEW.business_id
     AND allocated_payment.status = 'completed';
  SELECT COALESCE(SUM(allocation.amount), 0)
    INTO allocated_to_payment
    FROM public.supplier_payment_allocations AS allocation
   WHERE allocation.payment_id = NEW.payment_id
     AND allocation.business_id = NEW.business_id;
  IF allocated_to_invoice + NEW.amount > invoice.total_amount
     OR allocated_to_payment + NEW.amount > payment.amount THEN
    RAISE EXCEPTION 'Supplier payment allocation exceeds the invoice or payment balance';
  END IF;
  RETURN NEW;
END;
$$;--> statement-breakpoint
CREATE TRIGGER "supplier_payment_allocations_insert_guard"
BEFORE INSERT ON "public"."supplier_payment_allocations"
FOR EACH ROW EXECUTE FUNCTION public.supplier_payment_allocations_insert_guard();--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.supplier_payment_allocations_total_guard()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public, pg_temp
AS $$
DECLARE
  payment_amount numeric(18, 2);
  allocated_amount numeric(18, 2);
BEGIN
  SELECT payment.amount
    INTO payment_amount
    FROM public.supplier_payments AS payment
   WHERE payment.id = NEW.payment_id
     AND payment.business_id = NEW.business_id;
  SELECT COALESCE(SUM(allocation.amount), 0)
    INTO allocated_amount
    FROM public.supplier_payment_allocations AS allocation
   WHERE allocation.payment_id = NEW.payment_id
     AND allocation.business_id = NEW.business_id;
  IF allocated_amount <> payment_amount THEN
    RAISE EXCEPTION 'Supplier payment must be fully allocated to invoices';
  END IF;
  RETURN NULL;
END;
$$;--> statement-breakpoint
CREATE CONSTRAINT TRIGGER "supplier_payment_allocations_total_check"
AFTER INSERT ON "public"."supplier_payment_allocations"
DEFERRABLE INITIALLY DEFERRED
FOR EACH ROW EXECUTE FUNCTION public.supplier_payment_allocations_total_guard();--> statement-breakpoint

CREATE OR REPLACE FUNCTION public.supplier_payment_reversals_insert_guard()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public, pg_temp
AS $$
BEGIN
  IF NOT EXISTS (
    SELECT 1
      FROM public.supplier_payments AS payment
      JOIN public.journal_entry_reversals AS reversal
        ON reversal.original_entry_id = payment.journal_entry_id
       AND reversal.reversal_entry_id = NEW.reversal_journal_entry_id
       AND reversal.business_id = payment.business_id
     WHERE payment.id = NEW.payment_id
       AND payment.business_id = NEW.business_id
       AND payment.status = 'completed'
  ) THEN
    RAISE EXCEPTION 'Supplier payment reversal requires a posted compensating journal entry';
  END IF;
  RETURN NEW;
END;
$$;--> statement-breakpoint
CREATE TRIGGER "supplier_payment_reversals_insert_guard"
BEFORE INSERT ON "public"."supplier_payment_reversals"
FOR EACH ROW EXECUTE FUNCTION public.supplier_payment_reversals_insert_guard();--> statement-breakpoint

CREATE OR REPLACE FUNCTION public.business_members_procurement_approval_lock()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public, pg_temp
AS $$
DECLARE
  affected_business_id uuid;
BEGIN
  affected_business_id := CASE WHEN TG_OP = 'DELETE' THEN OLD.business_id ELSE NEW.business_id END;
  IF EXISTS (
    SELECT 1
      FROM public.purchase_orders AS purchase_order
      JOIN public.purchase_order_approvals AS approval
        ON approval.purchase_order_id = purchase_order.id
       AND approval.business_id = purchase_order.business_id
     WHERE purchase_order.business_id = affected_business_id
       AND purchase_order.status = 'pending_approval'
       AND approval.decision = 'pending'
  ) OR EXISTS (
    SELECT 1
      FROM public.purchase_order_cancellations AS cancellation
      JOIN public.purchase_order_cancellation_approvals AS approval
        ON approval.cancellation_id = cancellation.id
       AND approval.business_id = cancellation.business_id
     WHERE cancellation.business_id = affected_business_id
       AND cancellation.status = 'pending_approval'
       AND approval.decision = 'pending'
  ) THEN
    RAISE EXCEPTION 'Founder membership cannot change while procurement approvals are pending';
  END IF;
  IF TG_OP = 'DELETE' THEN
    RETURN OLD;
  END IF;
  RETURN NEW;
END;
$$;--> statement-breakpoint
CREATE TRIGGER "business_members_procurement_approval_lock"
BEFORE INSERT OR UPDATE OR DELETE ON "public"."business_members"
FOR EACH ROW EXECUTE FUNCTION public.business_members_procurement_approval_lock();--> statement-breakpoint

ALTER TABLE "public"."suppliers" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "public"."supplier_contacts" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "public"."supplier_addresses" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "public"."supplier_documents" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "public"."inventory_items" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "public"."inventory_stock_movements" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "public"."purchase_orders" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "public"."purchase_order_items" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "public"."purchase_order_approvals" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "public"."purchase_order_cancellations" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "public"."purchase_order_cancellation_approvals" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "public"."supplier_goods_receipts" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "public"."supplier_goods_receipt_items" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "public"."supplier_invoices" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "public"."supplier_invoice_items" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "public"."supplier_payments" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "public"."supplier_payment_allocations" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "public"."supplier_payment_reversals" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint

CREATE POLICY "suppliers_select_procurement_member" ON "public"."suppliers"
FOR SELECT TO authenticated USING (public.procurement_can_view(business_id));--> statement-breakpoint
CREATE POLICY "supplier_contacts_select_procurement_member" ON "public"."supplier_contacts"
FOR SELECT TO authenticated USING (public.procurement_can_view(business_id));--> statement-breakpoint
CREATE POLICY "supplier_addresses_select_procurement_member" ON "public"."supplier_addresses"
FOR SELECT TO authenticated USING (public.procurement_can_view(business_id));--> statement-breakpoint
CREATE POLICY "supplier_documents_select_procurement_member" ON "public"."supplier_documents"
FOR SELECT TO authenticated USING (public.procurement_can_view(business_id));--> statement-breakpoint
CREATE POLICY "inventory_items_select_procurement_member" ON "public"."inventory_items"
FOR SELECT TO authenticated USING (public.procurement_can_view(business_id));--> statement-breakpoint
CREATE POLICY "inventory_stock_movements_select_procurement_member" ON "public"."inventory_stock_movements"
FOR SELECT TO authenticated USING (public.procurement_can_view(business_id));--> statement-breakpoint
CREATE POLICY "purchase_orders_select_procurement_member" ON "public"."purchase_orders"
FOR SELECT TO authenticated USING (public.procurement_can_view(business_id));--> statement-breakpoint
CREATE POLICY "purchase_order_items_select_procurement_member" ON "public"."purchase_order_items"
FOR SELECT TO authenticated USING (public.procurement_can_view(business_id));--> statement-breakpoint
CREATE POLICY "purchase_order_approvals_select_procurement_member" ON "public"."purchase_order_approvals"
FOR SELECT TO authenticated USING (public.procurement_can_view(business_id));--> statement-breakpoint
CREATE POLICY "purchase_order_cancellations_select_procurement_member" ON "public"."purchase_order_cancellations"
FOR SELECT TO authenticated USING (public.procurement_can_view(business_id));--> statement-breakpoint
CREATE POLICY "purchase_order_cancellation_approvals_select_procurement_member" ON "public"."purchase_order_cancellation_approvals"
FOR SELECT TO authenticated USING (public.procurement_can_view(business_id));--> statement-breakpoint
CREATE POLICY "supplier_goods_receipts_select_procurement_member" ON "public"."supplier_goods_receipts"
FOR SELECT TO authenticated USING (public.procurement_can_view(business_id));--> statement-breakpoint
CREATE POLICY "supplier_goods_receipt_items_select_procurement_member" ON "public"."supplier_goods_receipt_items"
FOR SELECT TO authenticated USING (public.procurement_can_view(business_id));--> statement-breakpoint
CREATE POLICY "supplier_invoices_select_procurement_member" ON "public"."supplier_invoices"
FOR SELECT TO authenticated USING (public.procurement_can_view(business_id));--> statement-breakpoint
CREATE POLICY "supplier_invoice_items_select_procurement_member" ON "public"."supplier_invoice_items"
FOR SELECT TO authenticated USING (public.procurement_can_view(business_id));--> statement-breakpoint
CREATE POLICY "supplier_payments_select_procurement_member" ON "public"."supplier_payments"
FOR SELECT TO authenticated USING (public.procurement_can_view(business_id));--> statement-breakpoint
CREATE POLICY "supplier_payment_allocations_select_procurement_member" ON "public"."supplier_payment_allocations"
FOR SELECT TO authenticated USING (public.procurement_can_view(business_id));--> statement-breakpoint
CREATE POLICY "supplier_payment_reversals_select_procurement_member" ON "public"."supplier_payment_reversals"
FOR SELECT TO authenticated USING (public.procurement_can_view(business_id));--> statement-breakpoint

CREATE OR REPLACE FUNCTION public.purchase_order_cancellations_write_guard()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public, pg_temp
AS $$
DECLARE
  approved_count integer;
  rejected_count integer;
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'Purchase order cancellation history cannot be deleted';
  END IF;
  IF TG_OP = 'INSERT' THEN
    IF NEW.status <> 'pending_approval'
       OR NEW.approved_at IS NOT NULL
       OR NOT EXISTS (
         SELECT 1
           FROM public.purchase_orders AS purchase_order
          WHERE purchase_order.id = NEW.purchase_order_id
            AND purchase_order.business_id = NEW.business_id
            AND purchase_order.status IN ('approved', 'partially_received')
       ) THEN
      RAISE EXCEPTION 'Cancellation requests require an active approved purchase order';
    END IF;
    RETURN NEW;
  END IF;
  IF (to_jsonb(NEW) - ARRAY['status', 'approved_at'])
     IS DISTINCT FROM
     (to_jsonb(OLD) - ARRAY['status', 'approved_at']) THEN
    RAISE EXCEPTION 'Purchase order cancellation terms are immutable';
  END IF;
  IF OLD.status <> 'pending_approval'
     OR NEW.status NOT IN ('approved', 'rejected') THEN
    RAISE EXCEPTION 'Cancellation requests can be decided only once';
  END IF;
  SELECT
    COUNT(*) FILTER (WHERE approval.decision = 'approved'),
    COUNT(*) FILTER (WHERE approval.decision = 'rejected')
    INTO approved_count, rejected_count
    FROM public.purchase_order_cancellation_approvals AS approval
   WHERE approval.cancellation_id = NEW.id
     AND approval.business_id = NEW.business_id;
  IF NEW.status = 'approved'
     AND (approved_count <> 3 OR NEW.approved_at IS NULL) THEN
    RAISE EXCEPTION 'All three founder approvals are required to cancel a purchase order';
  END IF;
  IF NEW.status = 'rejected'
     AND (rejected_count = 0 OR NEW.approved_at IS NOT NULL) THEN
    RAISE EXCEPTION 'Rejected cancellation must have a rejecting founder and no approval timestamp';
  END IF;
  RETURN NEW;
END;
$$;--> statement-breakpoint
CREATE TRIGGER "purchase_order_cancellations_write_guard"
BEFORE INSERT OR UPDATE OR DELETE ON "public"."purchase_order_cancellations"
FOR EACH ROW EXECUTE FUNCTION public.purchase_order_cancellations_write_guard();--> statement-breakpoint

CREATE OR REPLACE FUNCTION public.purchase_order_cancellation_approvals_write_guard()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public, pg_temp
AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'Cancellation approval history cannot be deleted';
  END IF;
  IF TG_OP = 'INSERT' THEN
    IF NEW.decision <> 'pending'
       OR NEW.decided_at IS NOT NULL
       OR NOT EXISTS (
         SELECT 1
           FROM public.purchase_order_cancellations AS cancellation
           JOIN public.business_members AS member
             ON member.business_id = cancellation.business_id
            AND member.user_id = NEW.founder_user_id
          WHERE cancellation.id = NEW.cancellation_id
            AND cancellation.business_id = NEW.business_id
            AND cancellation.status = 'pending_approval'
            AND member.role = 'partner'
            AND member.status = 'active'
            AND member.ownership_shares = 1
       ) THEN
      RAISE EXCEPTION 'Invalid cancellation approval snapshot';
    END IF;
    RETURN NEW;
  END IF;
  IF OLD.decision <> 'pending'
     OR NEW.decision NOT IN ('approved', 'rejected')
     OR NEW.decided_at IS NULL
     OR (to_jsonb(NEW) - ARRAY['decision', 'comment', 'decided_at'])
        IS DISTINCT FROM
        (to_jsonb(OLD) - ARRAY['decision', 'comment', 'decided_at']) THEN
    RAISE EXCEPTION 'Cancellation approvals can be decided only once';
  END IF;
  RETURN NEW;
END;
$$;--> statement-breakpoint
CREATE TRIGGER "purchase_order_cancellation_approvals_write_guard"
BEFORE INSERT OR UPDATE OR DELETE ON "public"."purchase_order_cancellation_approvals"
FOR EACH ROW EXECUTE FUNCTION public.purchase_order_cancellation_approvals_write_guard();--> statement-breakpoint

CREATE OR REPLACE FUNCTION public.purchase_order_totals_deferred_check()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public, pg_temp
AS $$
DECLARE
  order_id uuid;
  target_business_id uuid;
  header public.purchase_orders%ROWTYPE;
  item_count integer;
  subtotal numeric(18, 2);
  discount numeric(18, 2);
  tax numeric(18, 2);
  total numeric(18, 2);
BEGIN
  IF TG_TABLE_NAME = 'purchase_orders' THEN
    order_id := NEW.id;
    target_business_id := NEW.business_id;
  ELSE
    order_id := NEW.purchase_order_id;
    target_business_id := NEW.business_id;
  END IF;
  SELECT * INTO header
    FROM public.purchase_orders AS purchase_order
   WHERE purchase_order.id = order_id
     AND purchase_order.business_id = target_business_id;
  SELECT
    COUNT(*),
    COALESCE(SUM(ROUND(item.quantity * item.unit_price, 2)), 0),
    COALESCE(SUM(item.discount_amount), 0),
    COALESCE(SUM(item.tax_amount), 0),
    COALESCE(SUM(item.line_total), 0)
    INTO item_count, subtotal, discount, tax, total
    FROM public.purchase_order_items AS item
   WHERE item.purchase_order_id = order_id
     AND item.business_id = target_business_id;
  IF header.id IS NULL OR item_count = 0
     OR header.subtotal <> subtotal
     OR header.discount_amount <> discount
     OR header.tax_amount <> tax
     OR header.total_amount <> total THEN
    RAISE EXCEPTION 'Purchase order totals must exactly match its immutable lines';
  END IF;
  RETURN NULL;
END;
$$;--> statement-breakpoint
CREATE CONSTRAINT TRIGGER "purchase_orders_totals_check"
AFTER INSERT ON "public"."purchase_orders"
DEFERRABLE INITIALLY DEFERRED
FOR EACH ROW EXECUTE FUNCTION public.purchase_order_totals_deferred_check();--> statement-breakpoint
CREATE CONSTRAINT TRIGGER "purchase_order_items_totals_check"
AFTER INSERT ON "public"."purchase_order_items"
DEFERRABLE INITIALLY DEFERRED
FOR EACH ROW EXECUTE FUNCTION public.purchase_order_totals_deferred_check();--> statement-breakpoint

CREATE OR REPLACE FUNCTION public.supplier_goods_receipt_totals_deferred_check()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public, pg_temp
AS $$
DECLARE
  receipt_id uuid;
  target_business_id uuid;
  header public.supplier_goods_receipts%ROWTYPE;
  item_count integer;
  recognized_total numeric(18, 2);
  journal_debit numeric(18, 2);
  journal_credit numeric(18, 2);
  received_not_invoiced_credit numeric(18, 2);
  missing_stock_movement integer;
BEGIN
  IF TG_TABLE_NAME = 'supplier_goods_receipts' THEN
    receipt_id := NEW.id;
    target_business_id := NEW.business_id;
  ELSE
    receipt_id := NEW.receipt_id;
    target_business_id := NEW.business_id;
  END IF;
  SELECT * INTO header
    FROM public.supplier_goods_receipts AS receipt
   WHERE receipt.id = receipt_id
     AND receipt.business_id = target_business_id;
  SELECT COUNT(*), COALESCE(SUM(item.recognized_amount), 0)
    INTO item_count, recognized_total
    FROM public.supplier_goods_receipt_items AS item
   WHERE item.receipt_id = receipt_id
     AND item.business_id = target_business_id;
  SELECT
    COALESCE(SUM(line.debit_amount), 0),
    COALESCE(SUM(line.credit_amount), 0),
    COALESCE(SUM(line.credit_amount) FILTER (
      WHERE account.system_key = 'goods_received_not_invoiced'
    ), 0)
    INTO journal_debit, journal_credit, received_not_invoiced_credit
    FROM public.journal_entry_lines AS line
    JOIN public.chart_of_accounts AS account
      ON account.id = line.account_id
     AND account.business_id = line.business_id
   WHERE line.journal_entry_id = header.journal_entry_id
     AND line.business_id = target_business_id;
  SELECT COUNT(*)
    INTO missing_stock_movement
    FROM public.supplier_goods_receipt_items AS item
    LEFT JOIN public.inventory_stock_movements AS movement
      ON movement.source_id = item.id
     AND movement.business_id = item.business_id
     AND movement.inventory_item_id = item.inventory_item_id
   WHERE item.receipt_id = receipt_id
     AND item.business_id = target_business_id
     AND item.inventory_item_id IS NOT NULL
     AND movement.id IS NULL;
  IF header.id IS NULL OR item_count = 0
     OR journal_debit <> recognized_total
     OR journal_credit <> recognized_total
     OR received_not_invoiced_credit <> recognized_total
     OR missing_stock_movement > 0 THEN
    RAISE EXCEPTION 'Goods receipt must exactly match its immutable lines, ledger posting, and stock movements';
  END IF;
  RETURN NULL;
END;
$$;--> statement-breakpoint
CREATE CONSTRAINT TRIGGER "supplier_goods_receipts_totals_check"
AFTER INSERT ON "public"."supplier_goods_receipts"
DEFERRABLE INITIALLY DEFERRED
FOR EACH ROW EXECUTE FUNCTION public.supplier_goods_receipt_totals_deferred_check();--> statement-breakpoint
CREATE CONSTRAINT TRIGGER "supplier_goods_receipt_items_totals_check"
AFTER INSERT ON "public"."supplier_goods_receipt_items"
DEFERRABLE INITIALLY DEFERRED
FOR EACH ROW EXECUTE FUNCTION public.supplier_goods_receipt_totals_deferred_check();--> statement-breakpoint

CREATE OR REPLACE FUNCTION public.supplier_invoice_totals_deferred_check()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public, pg_temp
AS $$
DECLARE
  invoice_id uuid;
  target_business_id uuid;
  header public.supplier_invoices%ROWTYPE;
  item_count integer;
  subtotal numeric(18, 2);
  discount numeric(18, 2);
  tax numeric(18, 2);
  total numeric(18, 2);
  journal_debit numeric(18, 2);
  journal_credit numeric(18, 2);
  payable_credit numeric(18, 2);
BEGIN
  IF TG_TABLE_NAME = 'supplier_invoices' THEN
    invoice_id := NEW.id;
    target_business_id := NEW.business_id;
  ELSE
    invoice_id := NEW.invoice_id;
    target_business_id := NEW.business_id;
  END IF;
  SELECT * INTO header
    FROM public.supplier_invoices AS invoice
   WHERE invoice.id = invoice_id
     AND invoice.business_id = target_business_id;
  SELECT
    COUNT(*),
    COALESCE(SUM(ROUND(item.quantity * item.unit_price, 2)), 0),
    COALESCE(SUM(item.discount_amount), 0),
    COALESCE(SUM(item.tax_amount), 0),
    COALESCE(SUM(item.line_total), 0)
    INTO item_count, subtotal, discount, tax, total
    FROM public.supplier_invoice_items AS item
   WHERE item.invoice_id = invoice_id
     AND item.business_id = target_business_id;
  SELECT
    COALESCE(SUM(line.debit_amount), 0),
    COALESCE(SUM(line.credit_amount), 0),
    COALESCE(SUM(line.credit_amount) FILTER (WHERE account.system_key = 'accounts_payable'), 0)
    INTO journal_debit, journal_credit, payable_credit
    FROM public.journal_entry_lines AS line
    JOIN public.chart_of_accounts AS account
      ON account.id = line.account_id
     AND account.business_id = line.business_id
   WHERE line.journal_entry_id = header.journal_entry_id
     AND line.business_id = target_business_id;
  IF header.id IS NULL OR item_count = 0
     OR header.subtotal <> subtotal
     OR header.discount_amount <> discount
     OR header.tax_amount <> tax
     OR header.total_amount <> total
     OR journal_debit <> journal_credit
     OR payable_credit <> header.total_amount THEN
    RAISE EXCEPTION 'Supplier invoice totals and journal entry must balance to its immutable lines';
  END IF;
  RETURN NULL;
END;
$$;--> statement-breakpoint
CREATE CONSTRAINT TRIGGER "supplier_invoices_totals_check"
AFTER INSERT ON "public"."supplier_invoices"
DEFERRABLE INITIALLY DEFERRED
FOR EACH ROW EXECUTE FUNCTION public.supplier_invoice_totals_deferred_check();--> statement-breakpoint
CREATE CONSTRAINT TRIGGER "supplier_invoice_items_totals_check"
AFTER INSERT ON "public"."supplier_invoice_items"
DEFERRABLE INITIALLY DEFERRED
FOR EACH ROW EXECUTE FUNCTION public.supplier_invoice_totals_deferred_check();--> statement-breakpoint

CREATE OR REPLACE FUNCTION public.supplier_invoice_status_guard()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public, pg_temp
AS $$
DECLARE
  paid numeric(18, 2);
  expected_status public.supplier_invoice_status;
BEGIN
  SELECT COALESCE(SUM(allocation.amount), 0)
    INTO paid
    FROM public.supplier_payment_allocations AS allocation
    JOIN public.supplier_payments AS payment
      ON payment.id = allocation.payment_id
     AND payment.business_id = allocation.business_id
   WHERE allocation.invoice_id = NEW.id
     AND allocation.business_id = NEW.business_id
     AND payment.status = 'completed';
  expected_status := CASE
    WHEN paid = 0 THEN 'open'::public.supplier_invoice_status
    WHEN paid >= NEW.total_amount THEN 'paid'::public.supplier_invoice_status
    ELSE 'partially_paid'::public.supplier_invoice_status
  END;
  IF NEW.status <> expected_status THEN
    RAISE EXCEPTION 'Supplier invoice status must match its posted payment allocations';
  END IF;
  RETURN NEW;
END;
$$;--> statement-breakpoint
CREATE TRIGGER "supplier_invoice_status_guard"
BEFORE UPDATE OF status ON "public"."supplier_invoices"
FOR EACH ROW EXECUTE FUNCTION public.supplier_invoice_status_guard();--> statement-breakpoint