CREATE OR REPLACE FUNCTION public.supplier_goods_receipt_totals_deferred_check()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public, pg_temp
AS $$
DECLARE
  target_receipt_id uuid;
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
    target_receipt_id := NEW.id;
    target_business_id := NEW.business_id;
  ELSE
    target_receipt_id := NEW.receipt_id;
    target_business_id := NEW.business_id;
  END IF;
  SELECT * INTO header
    FROM public.supplier_goods_receipts AS receipt
   WHERE receipt.id = target_receipt_id
     AND receipt.business_id = target_business_id;
  SELECT COUNT(*), COALESCE(SUM(item.recognized_amount), 0)
    INTO item_count, recognized_total
    FROM public.supplier_goods_receipt_items AS item
   WHERE item.receipt_id = target_receipt_id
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
   WHERE item.receipt_id = target_receipt_id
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

CREATE OR REPLACE FUNCTION public.supplier_invoice_totals_deferred_check()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public, pg_temp
AS $$
DECLARE
  target_invoice_id uuid;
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
    target_invoice_id := NEW.id;
    target_business_id := NEW.business_id;
  ELSE
    target_invoice_id := NEW.invoice_id;
    target_business_id := NEW.business_id;
  END IF;
  SELECT * INTO header
    FROM public.supplier_invoices AS invoice
   WHERE invoice.id = target_invoice_id
     AND invoice.business_id = target_business_id;
  SELECT
    COUNT(*),
    COALESCE(SUM(ROUND(item.quantity * item.unit_price, 2)), 0),
    COALESCE(SUM(item.discount_amount), 0),
    COALESCE(SUM(item.tax_amount), 0),
    COALESCE(SUM(item.line_total), 0)
    INTO item_count, subtotal, discount, tax, total
    FROM public.supplier_invoice_items AS item
   WHERE item.invoice_id = target_invoice_id
     AND item.business_id = target_business_id;
  SELECT
    COALESCE(SUM(line.debit_amount), 0),
    COALESCE(SUM(line.credit_amount), 0),
    COALESCE(SUM(line.credit_amount) FILTER (
      WHERE account.system_key = 'accounts_payable'
    ), 0)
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
$$;
