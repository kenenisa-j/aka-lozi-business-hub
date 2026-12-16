CREATE OR REPLACE FUNCTION "public"."assert_expense_approval_state"(
  "target_expense_id" uuid
)
RETURNS void
LANGUAGE plpgsql
SET search_path = pg_catalog, public
AS $$
DECLARE
  target "public"."expenses"%ROWTYPE;
  valid_round boolean;
BEGIN
  SELECT e.* INTO target
  FROM "public"."expenses" e
  WHERE e."id" = target_expense_id;
  IF NOT FOUND THEN
    RETURN;
  END IF;

  IF target."status" = 'pending_approval' THEN
    SELECT EXISTS (
      SELECT 1
      FROM "public"."expense_approval_rounds" r
      WHERE r."business_id" = target."business_id"
        AND r."expense_id" = target."id"
        AND r."revision_number" = target."revision_number"
        AND r."status" = 'pending'
        AND (SELECT COUNT(*) FROM "public"."expense_approvals" a
             WHERE a."approval_round_id" = r."id") = 3
        AND EXISTS (
          SELECT 1 FROM "public"."expense_approvals" a
          WHERE a."approval_round_id" = r."id"
            AND a."founder_user_id" = target."created_by_user_id"
        )
    ) INTO valid_round;
    IF NOT valid_round THEN
      RAISE EXCEPTION 'Pending expenses require three approvals for the current revision';
    END IF;
  ELSIF target."status" IN ('approved', 'rejected') THEN
    SELECT EXISTS (
      SELECT 1
      FROM "public"."expense_approval_rounds" r
      WHERE r."business_id" = target."business_id"
        AND r."expense_id" = target."id"
        AND r."revision_number" = target."revision_number"
        AND r."status"::text = target."status"::text
        AND (SELECT COUNT(*) FROM "public"."expense_approvals" a
             WHERE a."approval_round_id" = r."id") = 3
        AND EXISTS (
          SELECT 1 FROM "public"."expense_approvals" a
          WHERE a."approval_round_id" = r."id"
            AND a."founder_user_id" = target."created_by_user_id"
        )
        AND (
          (target."status" = 'approved' AND NOT EXISTS (
            SELECT 1 FROM "public"."expense_approvals" a
            WHERE a."approval_round_id" = r."id"
              AND a."decision" <> 'approved'
          ))
          OR
          (target."status" = 'rejected' AND EXISTS (
            SELECT 1 FROM "public"."expense_approvals" a
            WHERE a."approval_round_id" = r."id"
              AND a."decision" = 'rejected'
          ))
        )
    ) INTO valid_round;
    IF NOT valid_round THEN
      RAISE EXCEPTION 'Expense approval status does not match its completed approval round';
    END IF;
  END IF;
END;
$$;