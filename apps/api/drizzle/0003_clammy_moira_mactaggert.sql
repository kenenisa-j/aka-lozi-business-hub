CREATE TYPE "public"."expense_approval_decision" AS ENUM('pending', 'approved', 'rejected');--> statement-breakpoint
CREATE TYPE "public"."expense_payment_method" AS ENUM('cash', 'bank_transfer', 'mobile_money', 'other');--> statement-breakpoint
CREATE TYPE "public"."expense_payment_source" AS ENUM('company_account', 'personal_funds');--> statement-breakpoint
CREATE TYPE "public"."expense_status" AS ENUM('draft', 'pending_approval', 'rejected', 'approved', 'posted', 'voided');--> statement-breakpoint
CREATE TYPE "public"."financial_account_type" AS ENUM('cash', 'bank', 'mobile_wallet', 'other');--> statement-breakpoint
CREATE TYPE "public"."journal_entry_status" AS ENUM('draft', 'posted', 'reversed');