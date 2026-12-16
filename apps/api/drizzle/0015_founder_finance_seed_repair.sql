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
  account."account_code",
  account."name",
  account."account_type"::"public"."ledger_account_type",
  account."system_key",
  TRUE,
  TRUE
FROM "public"."businesses" AS business
CROSS JOIN (VALUES
  ('1400', 'Founder advances receivable', 'asset', 'founder_advances_receivable'),
  ('2300', 'Business loans payable', 'liability', 'business_loans_payable'),
  ('2400', 'Founder salaries payable', 'liability', 'founder_salary_payable'),
  ('3200', 'Founder profit distributions', 'equity', 'founder_distributions'),
  ('3300', 'Founder withdrawals', 'equity', 'founder_withdrawals'),
  ('5200', 'Founder salaries', 'expense', 'founder_salary_expense')
) AS account("account_code", "name", "account_type", "system_key")
ON CONFLICT DO NOTHING;--> statement-breakpoint
DO $$
BEGIN
  IF EXISTS (
    SELECT 1
    FROM "public"."businesses" AS business
    CROSS JOIN (VALUES
      ('asset', 'founder_advances_receivable'),
      ('liability', 'business_loans_payable'),
      ('liability', 'founder_salary_payable'),
      ('equity', 'founder_distributions'),
      ('equity', 'founder_withdrawals'),
      ('expense', 'founder_salary_expense')
    ) AS expected("account_type", "system_key")
    LEFT JOIN "public"."chart_of_accounts" AS account
      ON account."business_id" = business."id"
     AND account."system_key" = expected."system_key"
     AND account."account_type"::text = expected."account_type"
     AND account."is_system_account"
     AND account."is_active"
    WHERE account."id" IS NULL
  ) THEN
    RAISE EXCEPTION 'Founder finance system accounts are missing or incorrectly configured';
  END IF;
END;
$$;