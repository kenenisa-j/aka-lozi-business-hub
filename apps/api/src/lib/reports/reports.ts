import { sql } from "drizzle-orm";
import { db } from "@/db";
import { requireBusinessPermission, type AuthenticatedContext } from "@/lib/auth/authorization";
import { assertId, operatorBalances, viewerRole } from "@/lib/cash/shared";
import { formatMinor, parseMoneyMinor } from "@/lib/sales/sale-math";

/**
 * Read-only reports. Every figure is computed in the database from the original records (sales,
 * sale lines, production batches, stock movements, the posted ledger, closings and handovers).
 * Nothing is stored or cached, so a report can never drift from its source. Dates are
 * Africa/Addis_Ababa business dates. A missing source is reported as missing, never filled in.
 */

export const SECTIONS = ["dashboard", "sales", "products", "operators", "production", "inventory", "finance", "cash"] as const;
export type Section = (typeof SECTIONS)[number];

export interface Filters {
  businessId: string;
  from: string;
  to: string;
  operatorId?: string;
  productId?: string;
  paymentMethod?: string;
  category?: string;
  batchId?: string;
}

const isDate = (v: string) => {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(v)) return false;
  const d = new Date(`${v}T00:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === v;
};
const num = (v: unknown) => Number(v ?? 0);
const minor = (v: string | null | undefined): bigint => {
  const t = String(v ?? "0");
  const neg = t.startsWith("-");
  const m = parseMoneyMinor(neg ? t.slice(1) : t, "amount");
  return neg ? -m : m;
};
const money = (v: string | null | undefined) => formatMinor(minor(v));
const SALE_DATE = sql`(s.sold_at AT TIME ZONE 'Africa/Addis_Ababa')::date`;

/** Who may read which section, and whose records. Enforced here, not in the app. */
async function access(actor: AuthenticatedContext, f: Filters, section: Section) {
  assertId(f.businessId, "business");
  if (!isDate(f.from) || !isDate(f.to) || f.from > f.to) throw new Error("Conflict: choose a valid date range");
  if (f.operatorId) assertId(f.operatorId, "operator");
  if (f.productId) assertId(f.productId, "product");
  if (f.batchId) assertId(f.batchId, "batch");
  if (f.paymentMethod && !["cash", "bank_transfer", "mobile_money"].includes(f.paymentMethod)) throw new Error("Conflict: unknown payment method");
  const role = await viewerRole(actor, f.businessId);
  if (role === "sales_operator") {
    if (!["dashboard", "sales", "products", "cash"].includes(section)) throw new Error("Forbidden: this report is not available to you");
    await requireBusinessPermission(actor, f.businessId, "reports.view_own", undefined, { allowSalesOperator: true });
    return { role, operatorId: actor.userId, own: true as const };
  }
  await requireBusinessPermission(actor, f.businessId, "reports.view");
  if (role !== "partner" && ["finance", "cash"].includes(section)) throw new Error("Forbidden: only founders can see money and cash reports");
  return { role, operatorId: f.operatorId, own: false as const };
}

const saleWhere = (f: Filters, operatorId: string | undefined) => {
  const c = [sql`s.business_id = ${f.businessId}`, sql`${SALE_DATE} BETWEEN ${f.from}::date AND ${f.to}::date`];
  if (operatorId) c.push(sql`s.operator_user_id = ${operatorId}`);
  if (f.paymentMethod) c.push(sql`s.payment_method = ${f.paymentMethod}`);
  if (f.productId) c.push(sql`l.product_id = ${f.productId}`);
  return sql.join(c, sql` AND `);
};

// ------------------------------------------------------------------------ sales

export async function salesReport(actor: AuthenticatedContext, f: Filters) {
  const a = await access(actor, f, "sales");
  const where = saleWhere(f, a.operatorId);
  const [t] = (await db.execute(sql`
    SELECT COUNT(DISTINCT s.id) FILTER (WHERE s.status = 'confirmed')::int AS sales,
           COUNT(DISTINCT s.id) FILTER (WHERE s.status = 'voided')::int AS voided_sales,
           COALESCE(SUM(l.line_total) FILTER (WHERE s.status = 'confirmed'), 0)::text AS gross,
           COALESCE(SUM(l.line_total) FILTER (WHERE s.status = 'voided'), 0)::text AS voided,
           COALESCE(SUM(l.quantity) FILTER (WHERE s.status = 'confirmed'), 0)::text AS items
      FROM sales s JOIN sale_lines l ON l.sale_id = s.id AND l.business_id = s.business_id WHERE ${where}`)) as unknown as Array<Record<string, string | number>>;
  const daily = (await db.execute(sql`
    SELECT ${SALE_DATE}::text AS day,
           COUNT(DISTINCT s.id) FILTER (WHERE s.status = 'confirmed')::int AS sales,
           COALESCE(SUM(l.line_total) FILTER (WHERE s.status = 'confirmed' AND s.payment_method = 'cash'), 0)::text AS cash,
           COALESCE(SUM(l.line_total) FILTER (WHERE s.status = 'confirmed' AND s.payment_method = 'bank_transfer'), 0)::text AS transfer,
           COALESCE(SUM(l.line_total) FILTER (WHERE s.status = 'confirmed' AND s.payment_method = 'mobile_money'), 0)::text AS mobile,
           COALESCE(SUM(l.line_total) FILTER (WHERE s.status = 'confirmed'), 0)::text AS total
      FROM sales s JOIN sale_lines l ON l.sale_id = s.id AND l.business_id = s.business_id WHERE ${where}
     GROUP BY 1 ORDER BY 1`)) as unknown as Array<Record<string, string | number>>;
  const gross = minor(String(t?.gross ?? "0"));
  const count = num(t?.sales);
  return {
    from: f.from, to: f.to, scope: a.own ? "mine" : "business",
    totals: {
      grossSales: formatMinor(gross),
      voidedSales: money(String(t?.voided ?? "0")),
      voidedCount: num(t?.voided_sales),
      returns: null as string | null,
      discounts: null as string | null,
      netSales: formatMinor(gross),
      transactions: count,
      itemsSold: String(t?.items ?? "0"),
      averageSale: count > 0 ? formatMinor(gross / BigInt(count)) : null,
    },
    daily: daily.map((d) => ({ date: d.day, sales: d.sales, cash: money(String(d.cash)), bankTransfer: money(String(d.transfer)), mobileMoney: money(String(d.mobile)), total: money(String(d.total)) })),
    notes: ["Voided sales are not counted as revenue.", "Returns and discounts are not recorded by the app yet, so none are subtracted."],
  };
}

export async function salesRecords(actor: AuthenticatedContext, f: Filters & { limit?: number; offset?: number }) {
  const a = await access(actor, f, "sales");
  const limit = Math.min(Math.max(Math.trunc(f.limit ?? 50), 1), 200);
  const offset = Math.max(Math.trunc(f.offset ?? 0), 0);
  const rows = (await db.execute(sql`
    SELECT s.id::text AS id, s.sale_number, ${SALE_DATE}::text AS day, s.payment_method, s.status, s.total_amount::text AS total, p.full_name AS operator
      FROM sales s LEFT JOIN profiles p ON p.id = s.operator_user_id
     WHERE ${sql.join([sql`s.business_id = ${f.businessId}`, sql`${SALE_DATE} BETWEEN ${f.from}::date AND ${f.to}::date`, ...(a.operatorId ? [sql`s.operator_user_id = ${a.operatorId}`] : []), ...(f.paymentMethod ? [sql`s.payment_method = ${f.paymentMethod}`] : []), ...(f.productId ? [sql`EXISTS (SELECT 1 FROM sale_lines l WHERE l.sale_id = s.id AND l.product_id = ${f.productId})`] : [])], sql` AND `)}
     ORDER BY s.sold_at DESC, s.sale_number DESC LIMIT ${limit} OFFSET ${offset}`)) as unknown as Array<Record<string, string>>;
  return { records: rows.map((r) => ({ id: r.id, saleRef: `S-${String(r.sale_number).padStart(5, "0")}`, date: r.day, paymentMethod: r.payment_method, status: r.status, total: r.total, operator: a.own ? null : r.operator })), hasMore: rows.length === limit };
}

// --------------------------------------------------------------------- products

export async function productReport(actor: AuthenticatedContext, f: Filters) {
  const a = await access(actor, f, "products");
  const where = saleWhere(f, a.operatorId);
  const rows = (await db.execute(sql`
    SELECT l.product_name, l.size_label,
           COALESCE(SUM(l.quantity) FILTER (WHERE s.status = 'confirmed'), 0)::text AS qty,
           COALESCE(SUM(l.line_total) FILTER (WHERE s.status = 'confirmed'), 0)::text AS gross,
           COALESCE(SUM(l.quantity) FILTER (WHERE s.status = 'voided'), 0)::text AS voided_qty,
           COALESCE(SUM(ROUND(l.quantity * l.unit_cost, 2)) FILTER (WHERE s.status = 'confirmed' AND l.unit_cost IS NOT NULL), 0)::text AS cost,
           COUNT(*) FILTER (WHERE s.status = 'confirmed' AND l.unit_cost IS NULL)::int AS cost_missing
      FROM sales s JOIN sale_lines l ON l.sale_id = s.id AND l.business_id = s.business_id WHERE ${where}
     GROUP BY l.product_name, l.size_label ORDER BY SUM(l.line_total) FILTER (WHERE s.status = 'confirmed') DESC NULLS LAST, l.product_name`)) as unknown as Array<Record<string, string | number>>;
  const trend = (await db.execute(sql`
    SELECT ${SALE_DATE}::text AS day, l.product_name || ' ' || l.size_label AS product, COALESCE(SUM(l.quantity), 0)::text AS qty
      FROM sales s JOIN sale_lines l ON l.sale_id = s.id AND l.business_id = s.business_id WHERE ${where} AND s.status = 'confirmed'
     GROUP BY 1, 2 ORDER BY 1, 2`)) as unknown as Array<{ day: string; product: string; qty: string }>;
  const products = rows.map((r) => {
    const gross = minor(String(r.gross));
    const qty = String(r.qty);
    const complete = num(r.cost_missing) === 0;
    const cost = minor(String(r.cost));
    return {
      product: String(r.product_name), size: String(r.size_label), quantitySold: qty, grossSales: formatMinor(gross),
      returns: null as string | null, netQuantity: qty, netRevenue: formatMinor(gross), voidedQuantity: String(r.voided_qty),
      averagePrice: Number(qty) > 0 ? formatMinor((gross * 1000n) / BigInt(Math.round(Number(qty) * 1000))) : null,
      costOfGoodsSold: complete ? formatMinor(cost) : null,
      grossProfit: complete ? formatMinor(gross - cost) : null,
      costComplete: complete,
    };
  });
  return {
    from: f.from, to: f.to, products,
    bestSelling: products.slice(0, 3).map((p) => `${p.product} ${p.size}`),
    lowestSelling: products.slice(-3).reverse().map((p) => `${p.product} ${p.size}`),
    trend,
    notes: ["Names and sizes are the ones recorded at the time of each sale.", "Cost and profit are shown only when every sale of the product has a recorded cost."],
  };
}

// -------------------------------------------------------------------- operators

export async function operatorReport(actor: AuthenticatedContext, f: Filters) {
  const a = await access(actor, f, "operators");
  const where = saleWhere(f, a.operatorId);
  const rows = (await db.execute(sql`
    SELECT s.operator_user_id::text AS id, COALESCE(p.full_name, 'Operator') AS name,
           COUNT(DISTINCT s.id) FILTER (WHERE s.status = 'confirmed')::int AS sales,
           COALESCE(SUM(l.quantity) FILTER (WHERE s.status = 'confirmed'), 0)::text AS items,
           COALESCE(SUM(l.line_total) FILTER (WHERE s.status = 'confirmed'), 0)::text AS total,
           COALESCE(SUM(l.line_total) FILTER (WHERE s.status = 'confirmed' AND s.payment_method = 'cash'), 0)::text AS cash,
           COALESCE(SUM(l.line_total) FILTER (WHERE s.status = 'confirmed' AND s.payment_method = 'bank_transfer'), 0)::text AS transfer,
           COALESCE(SUM(l.line_total) FILTER (WHERE s.status = 'confirmed' AND s.payment_method = 'mobile_money'), 0)::text AS mobile,
           COUNT(DISTINCT s.id) FILTER (WHERE s.status = 'voided')::int AS voids,
           COALESCE(SUM(l.line_total) FILTER (WHERE s.status = 'voided'), 0)::text AS voided_total
      FROM sales s JOIN sale_lines l ON l.sale_id = s.id AND l.business_id = s.business_id LEFT JOIN profiles p ON p.id = s.operator_user_id
     WHERE ${where} GROUP BY s.operator_user_id, p.full_name ORDER BY SUM(l.line_total) FILTER (WHERE s.status = 'confirmed') DESC NULLS LAST`)) as unknown as Array<Record<string, string | number>>;
  const closings = (await db.execute(sql`
    SELECT operator_user_id::text AS id, COUNT(*) FILTER (WHERE status IN ('submitted', 'under_review', 'accepted'))::int AS submitted,
           COUNT(*) FILTER (WHERE status = 'accepted')::int AS accepted
      FROM daily_closings WHERE business_id = ${f.businessId} AND business_date BETWEEN ${f.from}::date AND ${f.to}::date GROUP BY 1`)) as unknown as Array<{ id: string; submitted: number; accepted: number }>;
  const balances = a.role === "partner" ? await operatorBalances(db, f.businessId, a.operatorId) : [];
  return {
    from: f.from, to: f.to,
    operators: rows.map((r) => {
      const c = closings.find((x) => x.id === r.id);
      const b = balances.find((x) => x.operatorId === r.id);
      const count = num(r.sales);
      return {
        operatorId: String(r.id), name: String(r.name), sales: count, itemsSold: String(r.items), totalSales: money(String(r.total)),
        averageSale: count > 0 ? formatMinor(minor(String(r.total)) / BigInt(count)) : null,
        cash: money(String(r.cash)), bankTransfer: money(String(r.transfer)), mobileMoney: money(String(r.mobile)),
        voids: num(r.voids), voidedTotal: money(String(r.voided_total)), returns: null as string | null,
        closingsSubmitted: c?.submitted ?? 0, closingsAccepted: c?.accepted ?? 0,
        outstandingCash: b ? formatMinor(b.outstandingMinor) : null,
        pendingHandover: b ? formatMinor(b.pendingMinor) : null,
      };
    }),
    notes: ["Outstanding cash is the amount up to now, not limited to the period.", "Founder-only money figures are left out for other roles."],
  };
}

// ------------------------------------------------------------------- production

export async function productionReport(actor: AuthenticatedContext, f: Filters) {
  await access(actor, f, "production");
  const base = sql`b.business_id = ${f.businessId} AND b.status = 'completed' AND b.production_date BETWEEN ${f.from}::date AND ${f.to}::date ${f.batchId ? sql`AND b.id = ${f.batchId}` : sql``}`;
  const [t] = (await db.execute(sql`SELECT COUNT(*)::int AS batches FROM production_batches b WHERE ${base}`)) as unknown as Array<{ batches: number }>;
  const outputs = (await db.execute(sql`
    SELECT o.product_name, o.size_label, COALESCE(SUM(o.containers), 0)::text AS containers, COALESCE(SUM(o.total_weight_kg), 0)::text AS kg
      FROM production_batches b JOIN production_outputs o ON o.batch_id = b.id WHERE ${base} ${f.productId ? sql`AND o.product_id = ${f.productId}` : sql``}
     GROUP BY 1, 2 ORDER BY 1, 2`)) as unknown as Array<{ product_name: string; size_label: string; containers: string; kg: string }>;
  const materials = (await db.execute(sql`
    SELECT m.item_name, i.category, m.unit, COALESCE(SUM(m.quantity), 0)::text AS qty
      FROM production_batches b JOIN production_materials m ON m.batch_id = b.id JOIN inventory_items i ON i.id = m.inventory_item_id
     WHERE ${base} GROUP BY 1, 2, 3 ORDER BY 2, 1`)) as unknown as Array<{ item_name: string; category: string; unit: string; qty: string }>;
  const losses = (await db.execute(sql`
    SELECT x.loss_type, x.label, x.unit, COALESCE(SUM(x.quantity), 0)::text AS qty
      FROM production_batches b JOIN production_losses x ON x.batch_id = b.id WHERE ${base} GROUP BY 1, 2, 3 ORDER BY 1, 2`)) as unknown as Array<{ loss_type: string; label: string; unit: string; qty: string }>;
  const byDate = (await db.execute(sql`
    SELECT b.production_date::text AS day, COALESCE(SUM(o.containers), 0)::text AS containers, COALESCE(SUM(o.total_weight_kg), 0)::text AS kg
      FROM production_batches b LEFT JOIN production_outputs o ON o.batch_id = b.id WHERE ${base} GROUP BY 1 ORDER BY 1`)) as unknown as Array<{ day: string; containers: string; kg: string }>;
  const byBatch = (await db.execute(sql`
    SELECT b.id::text AS id, b.batch_number, b.production_date::text AS day, COALESCE(SUM(o.containers), 0)::text AS containers, COALESCE(SUM(o.total_weight_kg), 0)::text AS kg
      FROM production_batches b LEFT JOIN production_outputs o ON o.batch_id = b.id WHERE ${base} GROUP BY b.id ORDER BY b.production_date DESC, b.batch_number DESC LIMIT 100`)) as unknown as Array<{ id: string; batch_number: string; day: string; containers: string; kg: string }>;
  // Yield: finished weight over the weight of raw materials and ingredients that went in, in kg only.
  // Packaging is never part of it, and anything not counted in kg is listed as excluded.
  const inputKg = materials.filter((m) => ["peanuts", "other_raw_materials"].includes(m.category) && m.unit.toLowerCase() === "kg").reduce((s, m) => s + Number(m.qty), 0);
  const excluded = materials.filter((m) => ["peanuts", "other_raw_materials"].includes(m.category) && m.unit.toLowerCase() !== "kg").map((m) => m.item_name);
  const outKg = outputs.reduce((s, o) => s + Number(o.kg), 0);
  const peanutsKg = materials.filter((m) => m.category === "peanuts" && m.unit.toLowerCase() === "kg").reduce((s, m) => s + Number(m.qty), 0);
  return {
    from: f.from, to: f.to, batches: num(t?.batches),
    output: outputs.map((o) => ({ product: o.product_name, size: o.size_label, containers: o.containers, weightKg: o.kg })),
    totalContainers: String(outputs.reduce((s, o) => s + Number(o.containers), 0)),
    totalOutputKg: outKg.toFixed(3),
    peanutsConsumedKg: peanutsKg.toFixed(3),
    consumed: materials.map((m) => ({ item: m.item_name, category: m.category, unit: m.unit, quantity: m.qty })),
    losses: losses.map((l) => ({ type: l.loss_type, item: l.label, unit: l.unit, quantity: l.qty })),
    byDate: byDate.map((d) => ({ date: d.day, containers: d.containers, weightKg: d.kg })),
    byBatch: byBatch.map((b) => ({ id: b.id, batchRef: `PB-${String(b.batch_number).padStart(5, "0")}`, date: b.day, containers: b.containers, weightKg: b.kg })),
    yield: { percent: inputKg > 0 ? Math.round((outKg / inputKg) * 1000) / 10 : null, inputKg: inputKg.toFixed(3), outputKg: outKg.toFixed(3), basis: "Finished weight / raw materials and ingredients counted in kg. Packaging is excluded.", excludedFromYield: excluded },
    notes: ["Only completed batches are counted; drafts and corrected batches are not."],
  };
}

// -------------------------------------------------------------------- inventory

export async function inventoryReport(actor: AuthenticatedContext, f: Filters & { limit?: number; offset?: number; movementType?: string }) {
  await access(actor, f, "inventory");
  const cat = f.category ? sql`AND i.category = ${f.category}` : sql``;
  const stock = (await db.execute(sql`
    SELECT i.id::text AS id, i.name, i.category, i.base_unit,
           EXISTS (SELECT 1 FROM sellable_products sp WHERE sp.inventory_item_id = i.id) AS is_finished,
           COALESCE(SUM(m.quantity_delta), 0)::text AS balance,
           COALESCE(SUM(CASE WHEN m.quantity_delta > 0 THEN m.total_cost ELSE -m.total_cost END) FILTER (WHERE m.total_cost IS NOT NULL), 0)::text AS value,
           COUNT(*) FILTER (WHERE m.total_cost IS NULL)::int AS uncosted
      FROM inventory_items i LEFT JOIN inventory_stock_movements m ON m.inventory_item_id = i.id AND m.business_id = i.business_id
     WHERE i.business_id = ${f.businessId} AND i.is_active AND i.is_stock_tracked ${cat} GROUP BY i.id ORDER BY i.category, lower(i.name)`)) as unknown as Array<Record<string, string | number | boolean>>;
  const flow = (await db.execute(sql`
    SELECT m.movement_type, COUNT(*)::int AS n, COALESCE(SUM(m.quantity_delta) FILTER (WHERE m.quantity_delta > 0), 0)::text AS inflow,
           COALESCE(SUM(-m.quantity_delta) FILTER (WHERE m.quantity_delta < 0), 0)::text AS outflow
      FROM inventory_stock_movements m JOIN inventory_items i ON i.id = m.inventory_item_id
     WHERE m.business_id = ${f.businessId} AND (m.created_at AT TIME ZONE 'Africa/Addis_Ababa')::date BETWEEN ${f.from}::date AND ${f.to}::date ${cat}
     GROUP BY 1 ORDER BY 1`)) as unknown as Array<{ movement_type: string; n: number; inflow: string; outflow: string }>;
  const limit = Math.min(Math.max(Math.trunc(f.limit ?? 50), 1), 200);
  const offset = Math.max(Math.trunc(f.offset ?? 0), 0);
  const movements = (await db.execute(sql`
    SELECT m.id::text AS id, i.name, m.movement_type, m.quantity_delta::text AS qty, m.unit, m.reference, m.created_at, m.source_type, m.source_id::text AS source_id
      FROM inventory_stock_movements m JOIN inventory_items i ON i.id = m.inventory_item_id
     WHERE m.business_id = ${f.businessId} AND (m.created_at AT TIME ZONE 'Africa/Addis_Ababa')::date BETWEEN ${f.from}::date AND ${f.to}::date ${cat}
       ${f.movementType ? sql`AND m.movement_type = ${f.movementType}` : sql``}
     ORDER BY m.created_at DESC, m.id DESC LIMIT ${limit} OFFSET ${offset}`)) as unknown as Array<Record<string, string>>;
  const items = stock.map((s) => ({
    id: String(s.id), name: String(s.name), category: String(s.category), unit: String(s.base_unit), isFinishedProduct: s.is_finished === true,
    balance: String(s.balance), lowStock: Number(s.balance) <= 0, valuation: num(s.uncosted) === 0 ? money(String(s.value)) : null,
  }));
  const valuedAll = stock.every((s) => num(s.uncosted) === 0);
  return {
    from: f.from, to: f.to, items, lowStock: items.filter((i) => i.lowStock).map((i) => i.name),
    totalValuation: valuedAll ? formatMinor(items.reduce((s, i) => s + minor(i.valuation), 0n)) : null,
    flow: flow.map((x) => ({ type: x.movement_type, movements: x.n, quantityIn: x.inflow, quantityOut: x.outflow })),
    movements: movements.map((m) => ({ id: m.id, item: m.name, type: m.movement_type, quantity: m.qty, unit: m.unit, reference: m.reference, at: m.created_at, source: m.source_type, sourceId: m.source_id })),
    hasMoreMovements: movements.length === limit,
    notes: ["Balances come from the stock movement records, not from sales.", "A value is shown only for items whose every movement has a recorded cost."],
  };
}

// --------------------------------------------------------------------- finance

export async function financeReport(actor: AuthenticatedContext, f: Filters) {
  await access(actor, f, "finance");
  const acct = (await db.execute(sql`
    SELECT a.account_code AS code,
           COALESCE(SUM(l.debit_amount) FILTER (WHERE e.entry_date BETWEEN ${f.from}::date AND ${f.to}::date), 0)::text AS debit,
           COALESCE(SUM(l.credit_amount) FILTER (WHERE e.entry_date BETWEEN ${f.from}::date AND ${f.to}::date), 0)::text AS credit,
           COALESCE(SUM(l.debit_amount - l.credit_amount) FILTER (WHERE e.entry_date <= ${f.to}::date), 0)::text AS balance
      FROM chart_of_accounts a
      LEFT JOIN journal_entry_lines l ON l.account_id = a.id AND l.business_id = a.business_id
      LEFT JOIN journal_entries e ON e.id = l.journal_entry_id AND e.status IN ('posted', 'reversed')
     WHERE a.business_id = ${f.businessId} AND a.account_code IN ('1000', '1010', '1020', '1050', '4000', '5000', '5300')
     GROUP BY a.account_code`)) as unknown as Array<{ code: string; debit: string; credit: string; balance: string }>;
  const by = (code: string) => acct.find((x) => x.code === code);
  const net = (code: string, side: "debit" | "credit") => minor(by(code)?.[side] ?? "0") - minor(by(code)?.[side === "debit" ? "credit" : "debit"] ?? "0");
  const revenue = net("4000", "credit");
  const cogs = net("5000", "debit");
  const [pending] = (await db.execute(sql`
    SELECT COUNT(*)::int AS n, COALESCE(SUM(total_amount), 0)::text AS value FROM sales
     WHERE business_id = ${f.businessId} AND status = 'confirmed' AND cogs_status = 'pending'
       AND (sold_at AT TIME ZONE 'Africa/Addis_Ababa')::date BETWEEN ${f.from}::date AND ${f.to}::date`)) as unknown as Array<{ n: number; value: string }>;
  const incomplete = num(pending?.n) > 0;
  const adjustments = (await db.execute(sql`
    SELECT COUNT(*)::int AS n, COALESCE(SUM(adjustment_amount), 0)::text AS total FROM daily_closings
     WHERE business_id = ${f.businessId} AND adjustment_journal_entry_id IS NOT NULL AND business_date BETWEEN ${f.from}::date AND ${f.to}::date`)) as unknown as Array<{ n: number; total: string }>;
  const heldBalances = await operatorBalances(db, f.businessId);
  const received = (await db.execute(sql`
    SELECT COALESCE(SUM(received_amount), 0)::text AS total FROM cash_handovers
     WHERE business_id = ${f.businessId} AND status IN ('confirmed', 'partially_confirmed')
       AND (confirmed_at AT TIME ZONE 'Africa/Addis_Ababa')::date BETWEEN ${f.from}::date AND ${f.to}::date`)) as unknown as Array<{ total: string }>;
  return {
    from: f.from, to: f.to,
    salesRevenue: formatMinor(revenue),
    costOfGoodsSold: formatMinor(cogs),
    grossProfit: incomplete ? null : formatMinor(revenue - cogs),
    grossProfitComplete: !incomplete,
    pendingCogsSales: num(pending?.n),
    pendingCogsSalesValue: money(pending?.value),
    cashReceipts: formatMinor(minor(by("1050")?.debit ?? "0")),
    bankReceipts: formatMinor(minor(by("1010")?.debit ?? "0")),
    mobileMoneyReceipts: formatMinor(minor(by("1020")?.debit ?? "0")),
    cashHeldByOperators: formatMinor(minor(by("1050")?.balance ?? "0")),
    cashConfirmedByFounders: money(received[0]?.total),
    outstandingOperatorCash: formatMinor(heldBalances.reduce((s, b) => s + b.outstandingMinor, 0n)),
    approvedAdjustments: { count: num(adjustments[0]?.n), total: money(adjustments[0]?.total) },
    notes: [
      "Figures come from posted ledger entries. Draft entries are not counted.",
      ...(incomplete ? [`Gross profit is incomplete: ${num(pending?.n)} sale(s) are still waiting for a cost.`] : []),
      "Receipts are the amounts debited to each receiving account in the period.",
    ],
  };
}

// ------------------------------------------------------------------------- cash

export async function cashReport(actor: AuthenticatedContext, f: Filters) {
  const a = await access(actor, f, "cash");
  const who = a.operatorId ? sql`AND operator_user_id = ${a.operatorId}` : sql``;
  const [c] = (await db.execute(sql`
    SELECT COUNT(*)::int AS closings, COALESCE(SUM(expected_cash), 0)::text AS expected, COALESCE(SUM(counted_cash), 0)::text AS counted,
           COALESCE(SUM(-cash_difference) FILTER (WHERE cash_difference < 0), 0)::text AS shortages,
           COALESCE(SUM(cash_difference) FILTER (WHERE cash_difference > 0), 0)::text AS overages
      FROM daily_closings WHERE business_id = ${f.businessId} AND status IN ('submitted', 'under_review', 'accepted', 'needs_correction', 'reopened') AND version > 0
       AND business_date BETWEEN ${f.from}::date AND ${f.to}::date ${who}`)) as unknown as Array<Record<string, string | number>>;
  const byDate = (await db.execute(sql`
    SELECT business_date::text AS day, COALESCE(SUM(expected_cash), 0)::text AS expected, COALESCE(SUM(counted_cash), 0)::text AS counted, COALESCE(SUM(cash_difference), 0)::text AS diff
      FROM daily_closings WHERE business_id = ${f.businessId} AND version > 0 AND business_date BETWEEN ${f.from}::date AND ${f.to}::date ${who} GROUP BY 1 ORDER BY 1`)) as unknown as Array<{ day: string; expected: string; counted: string; diff: string }>;
  const byOperator = (await db.execute(sql`
    SELECT operator_name AS name, COALESCE(SUM(expected_cash), 0)::text AS expected, COALESCE(SUM(counted_cash), 0)::text AS counted, COALESCE(SUM(cash_difference), 0)::text AS diff
      FROM daily_closings WHERE business_id = ${f.businessId} AND version > 0 AND business_date BETWEEN ${f.from}::date AND ${f.to}::date ${who} GROUP BY 1 ORDER BY 1`)) as unknown as Array<{ name: string; expected: string; counted: string; diff: string }>;
  const { handoverReport } = await import("@/lib/cash/handovers");
  const h = await handoverReport(actor, { businessId: f.businessId, from: f.from, to: f.to, operatorId: a.operatorId });
  const balances = (await operatorBalances(db, f.businessId, a.operatorId)).map((b) => ({
    operatorName: b.operatorName, outstanding: formatMinor(b.outstandingMinor), pending: formatMinor(b.pendingMinor), disputed: formatMinor(b.disputedMinor),
  }));
  return {
    from: f.from, to: f.to, closingsSubmitted: num(c?.closings),
    expectedCash: money(String(c?.expected)), countedCash: money(String(c?.counted)), shortages: money(String(c?.shortages)), overages: money(String(c?.overages)),
    declaredForHandover: h.declared, confirmedReceived: h.confirmedReceived, pendingHandovers: h.pendingConfirmation, disputed: h.disputed,
    outstandingNow: h.outstandingNow, byOperator: byOperator.map((x) => ({ name: x.name, expected: money(x.expected), counted: money(x.counted), difference: money(x.diff) })),
    byFounder: h.byFounder, byDate: byDate.map((x) => ({ date: x.day, expected: money(x.expected), counted: money(x.counted), difference: money(x.diff) })),
    balances,
    notes: ["Sales revenue and physical cash are different things: this report is about the cash.", "A handover waiting for a founder is never counted as received."],
  };
}

// -------------------------------------------------------------------- dashboard

export async function dashboardReport(actor: AuthenticatedContext, f: Filters) {
  const a = await access(actor, f, "dashboard");
  const sales = await salesReport(actor, f);
  const products = await productReport(actor, f);
  const completeCost = products.products.length > 0 && products.products.every((p) => p.costComplete);
  const cogs = completeCost ? products.products.reduce((s, p) => s + minor(p.costOfGoodsSold), 0n) : null;
  const byMethod = sales.daily.reduce(
    (acc, d) => ({ cash: acc.cash + minor(d.cash), bank: acc.bank + minor(d.bankTransfer), mobile: acc.mobile + minor(d.mobileMoney) }),
    { cash: 0n, bank: 0n, mobile: 0n },
  );
  const out = {
    from: f.from, to: f.to, scope: a.own ? "mine" : "business",
    kpis: {
      grossSales: sales.totals.grossSales, netSales: sales.totals.netSales, completedSales: sales.totals.transactions,
      productsSold: sales.totals.itemsSold, averageSale: sales.totals.averageSale,
      costOfGoodsSold: cogs === null ? null : formatMinor(cogs),
      grossProfit: cogs === null ? null : formatMinor(minor(sales.totals.netSales) - cogs),
      costComplete: completeCost,
    },
    revenueOverTime: sales.daily.map((d) => ({ label: d.date, value: d.total })),
    byPaymentMethod: [
      { label: "Cash", value: formatMinor(byMethod.cash) },
      { label: "Bank transfer", value: formatMinor(byMethod.bank) },
      { label: "Mobile money", value: formatMinor(byMethod.mobile) },
    ],
    topProducts: products.products.slice(0, 5).map((p) => ({ label: `${p.product} ${p.size}`, value: p.quantitySold })),
    bySize: products.products.map((p) => ({ label: p.size, value: p.quantitySold })),
    production: null as null | { output: { label: string; value: string }[]; consumption: { label: string; value: string }[]; batches: number; totalOutputKg: string; lossCount: number },
    inventory: null as null | { lowStock: string[]; items: number },
    cash: null as null | { collected: string; handedOver: string; outstanding: string },
    notes: ["Every figure is calculated from the original records.", ...(completeCost ? [] : ["Cost of goods sold and profit are blank because some sales have no recorded cost yet."])],
  };
  if (!a.own) {
    const p = await productionReport(actor, f);
    out.production = {
      output: p.byDate.map((d) => ({ label: d.date, value: d.weightKg })),
      consumption: p.consumed.filter((c) => c.category === "peanuts" || c.category === "other_raw_materials").map((c) => ({ label: c.item, value: c.quantity })),
      batches: p.batches, totalOutputKg: p.totalOutputKg, lossCount: p.losses.length,
    };
    const inv = await inventoryReport(actor, { ...f, limit: 1 });
    out.inventory = { lowStock: inv.lowStock, items: inv.items.length };
  }
  if (a.own || a.role === "partner") {
    const c = await cashReport(actor, f);
    const s = await salesReport(actor, f);
    out.cash = { collected: s.daily.reduce((acc, d) => acc + minor(d.cash), 0n) > 0n ? formatMinor(s.daily.reduce((acc, d) => acc + minor(d.cash), 0n)) : "0.00", handedOver: c.confirmedReceived, outstanding: c.outstandingNow };
  }
  return out;
}

// ----------------------------------------------------------------------- export

const q = (v: unknown) => {
  const s = String(v ?? "");
  const safe = /^[=+\-@]/.test(s) ? `'${s}` : s; // never let a cell start a spreadsheet formula
  return /[",\n]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe;
};
const table = (head: string[], rows: unknown[][]) => [head.map(q).join(","), ...rows.map((r) => r.map(q).join(","))].join("\n");

/** Exports use the very same functions and filters as the screens, so the numbers cannot differ. */
export async function exportReport(actor: AuthenticatedContext, section: Section, f: Filters) {
  const [business] = (await db.execute(sql`SELECT name FROM businesses WHERE id = ${f.businessId}`)) as unknown as Array<{ name: string }>;
  let title = "";
  let totals: Array<[string, unknown]> = [];
  let head: string[] = [];
  let rows: unknown[][] = [];
  let notes: string[] = [];
  if (section === "sales") {
    const r = await salesReport(actor, f);
    title = "Sales report";
    totals = Object.entries(r.totals).map(([k, v]) => [k, v ?? "not recorded"]);
    head = ["Date", "Sales", "Cash", "Bank transfer", "Mobile money", "Total"];
    rows = r.daily.map((d) => [d.date, d.sales, d.cash, d.bankTransfer, d.mobileMoney, d.total]);
    notes = r.notes;
  } else if (section === "products") {
    const r = await productReport(actor, f);
    title = "Product performance";
    head = ["Product", "Size", "Quantity sold", "Gross sales", "Voided quantity", "Average price", "Cost of goods", "Gross profit"];
    rows = r.products.map((p) => [p.product, p.size, p.quantitySold, p.grossSales, p.voidedQuantity, p.averagePrice ?? "", p.costOfGoodsSold ?? "cost pending", p.grossProfit ?? "incomplete"]);
    notes = r.notes;
  } else if (section === "operators") {
    const r = await operatorReport(actor, f);
    title = "Sales operator performance";
    head = ["Operator", "Sales", "Items", "Total", "Average", "Cash", "Bank transfer", "Mobile money", "Voids", "Closings submitted", "Outstanding cash"];
    rows = r.operators.map((o) => [o.name, o.sales, o.itemsSold, o.totalSales, o.averageSale ?? "", o.cash, o.bankTransfer, o.mobileMoney, o.voids, o.closingsSubmitted, o.outstandingCash ?? ""]);
    notes = r.notes;
  } else if (section === "production") {
    const r = await productionReport(actor, f);
    title = "Production report";
    totals = [["batches", r.batches], ["containers", r.totalContainers], ["output kg", r.totalOutputKg], ["yield %", r.yield.percent ?? "not enough data"]];
    head = ["Batch", "Date", "Containers", "Weight kg"];
    rows = r.byBatch.map((b) => [b.batchRef, b.date, b.containers, b.weightKg]);
    notes = [...r.notes, r.yield.basis];
  } else if (section === "inventory") {
    const r = await inventoryReport(actor, f);
    title = "Inventory report";
    head = ["Item", "Category", "Unit", "Balance", "Low stock", "Value"];
    rows = r.items.map((i) => [i.name, i.category, i.unit, i.balance, i.lowStock ? "yes" : "no", i.valuation ?? "cost not recorded"]);
    notes = r.notes;
  } else if (section === "finance") {
    const r = await financeReport(actor, f);
    title = "Financial report";
    head = ["Measure", "Amount (ETB)"];
    rows = [["Sales revenue", r.salesRevenue], ["Cost of goods sold", r.costOfGoodsSold], ["Gross profit", r.grossProfit ?? "incomplete: cost pending"], ["Cash receipts", r.cashReceipts], ["Bank receipts", r.bankReceipts], ["Mobile money receipts", r.mobileMoneyReceipts], ["Cash held by operators", r.cashHeldByOperators], ["Cash confirmed by founders", r.cashConfirmedByFounders], ["Outstanding operator cash", r.outstandingOperatorCash]];
    notes = r.notes;
  } else if (section === "cash") {
    const r = await cashReport(actor, f);
    title = "Cash accountability";
    head = ["Date", "Expected cash", "Counted cash", "Difference"];
    rows = r.byDate.map((d) => [d.date, d.expected, d.counted, d.difference]);
    totals = [["declared for handover", r.declaredForHandover], ["confirmed received", r.confirmedReceived], ["pending", r.pendingHandovers], ["disputed", r.disputed], ["outstanding now", r.outstandingNow]];
    notes = r.notes;
  } else {
    throw new Error("Conflict: choose a report to export");
  }
  const filters = [f.operatorId && `operator ${f.operatorId}`, f.productId && `product ${f.productId}`, f.paymentMethod && `payment ${f.paymentMethod}`, f.category && `category ${f.category}`, f.batchId && `batch ${f.batchId}`].filter(Boolean).join("; ") || "none";
  const csv = [
    [q(business?.name ?? "AKA LOZI")],
    [q(title)],
    [`Period,${f.from} to ${f.to}`],
    [`Generated,${new Date().toISOString()}`],
    [`Filters,${q(filters)}`],
    ["Currency,ETB (Africa/Addis_Ababa dates)"],
    ...totals.map(([k, v]) => [`${q(k)},${q(v)}`]),
    [""],
    [table(head, rows)],
    [""],
    ...notes.map((n) => [`Note,${q(n)}`]),
  ].map((l) => l.join(",")).join("\n");
  return { fileName: `${title.toLowerCase().replace(/\s+/g, "-")}-${f.from}-${f.to}.csv`, contentType: "text/csv; charset=utf-8", body: csv };
}
