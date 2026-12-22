-- Sales Operator role (step 1 of 2).
-- A new enum value cannot be used in the transaction that adds it, so this file
-- only adds the value. 0023 (which uses it) is applied afterwards, on its own.
ALTER TYPE "public"."member_role" ADD VALUE IF NOT EXISTS 'sales_operator';
