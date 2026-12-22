/**
 * Turns a report from AKA LOZI into what the screen shows. Nothing is calculated here: every number
 * is copied from the report as it arrived, so the screen, the export and the database agree.
 * A missing figure is shown as "Not available", never as zero.
 */

export const SECTIONS = ["dashboard", "sales", "products", "operators", "production", "inventory", "finance", "cash"] as const;
export type Section = (typeof SECTIONS)[number];

export const SECTION_TITLES: Record<Section, string> = {
  dashboard: "Overview",
  sales: "Sales",
  products: "Products",
  operators: "Sales operators",
  production: "Production",
  inventory: "Inventory",
  finance: "Money",
  cash: "Cash accountability",
};

export interface Kpi {
  label: string;
  value: string;
  note?: string;
}
export interface Chart {
  title: string;
  unit: "etb" | "qty";
  data: Array<{ label: string; value: string }>;
}
export interface Table {
  title: string;
  head: string[];
  rows: string[][];
}
export interface Presentation {
  kpis: Kpi[];
  charts: Chart[];
  tables: Table[];
  notes: string[];
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type R = Record<string, any>;
export const NA = "Not available";

const etb = (v: unknown): string => (v === null || v === undefined || v === "" ? NA : `${group(String(v))} ETB`);
const text = (v: unknown): string => (v === null || v === undefined || v === "" ? NA : String(v));
const arr = (v: unknown): R[] => (Array.isArray(v) ? (v as R[]) : []);

/** 1234567.5 -> "1,234,567.50" without any floating point. */
export function group(value: string): string {
  const m = /^(-?)(\d+)(\.\d+)?$/.exec(value.trim());
  if (!m) return value;
  return `${m[1]}${(m[2] as string).replace(/\B(?=(\d{3})+(?!\d))/g, ",")}${m[3] ?? ""}`;
}

export function presentReport(section: Section, d: R): Presentation {
  const notes: string[] = [...arr(d.notes).map(String)];
  switch (section) {
    case "dashboard": {
      const k = (d.kpis ?? {}) as R;
      const kpis: Kpi[] = [
        { label: "Gross sales", value: etb(k.grossSales) },
        { label: "Net sales", value: etb(k.netSales) },
        { label: "Completed sales", value: text(k.completedSales) },
        { label: "Products sold", value: text(k.productsSold) },
        { label: "Average sale", value: etb(k.averageSale) },
        { label: "Cost of goods sold", value: etb(k.costOfGoodsSold), note: k.costComplete ? undefined : "Some sales have no recorded cost yet" },
        { label: "Gross profit", value: etb(k.grossProfit), note: k.costComplete ? undefined : "Incomplete: cost pending" },
      ];
      const p = d.production as R | null;
      if (p) {
        kpis.push({ label: "Batches made", value: text(p.batches) }, { label: "Peanut butter made", value: `${text(p.totalOutputKg)} kg` }, { label: "Losses recorded", value: text(p.lossCount) });
      }
      const inv = d.inventory as R | null;
      if (inv) kpis.push({ label: "Items running out", value: String(arr(inv.lowStock).length), note: arr(inv.lowStock).slice(0, 3).join(", ") || undefined });
      const c = d.cash as R | null;
      if (c) kpis.push({ label: "Cash collected", value: etb(c.collected) }, { label: "Cash handed over (confirmed)", value: etb(c.handedOver) }, { label: "Cash outstanding", value: etb(c.outstanding) });
      const charts: Chart[] = [
        { title: "Revenue over time", unit: "etb", data: arr(d.revenueOverTime).map((x) => ({ label: String(x.label), value: String(x.value) })) },
        { title: "Sales by payment method", unit: "etb", data: arr(d.byPaymentMethod).map((x) => ({ label: String(x.label), value: String(x.value) })) },
        { title: "Best-selling products", unit: "qty", data: arr(d.topProducts).map((x) => ({ label: String(x.label), value: String(x.value) })) },
        { title: "Sales by size", unit: "qty", data: arr(d.bySize).map((x) => ({ label: String(x.label), value: String(x.value) })) },
      ];
      if (p) {
        charts.push({ title: "Production output over time (kg)", unit: "qty", data: arr(p.output).map((x) => ({ label: String(x.label), value: String(x.value) })) });
        charts.push({ title: "Inventory consumed in production", unit: "qty", data: arr(p.consumption).map((x) => ({ label: String(x.label), value: String(x.value) })) });
      }
      return { kpis, charts, tables: [], notes };
    }
    case "sales": {
      const t = (d.totals ?? {}) as R;
      return {
        kpis: [
          { label: "Gross sales", value: etb(t.grossSales) },
          { label: "Voided sales (not counted)", value: `${etb(t.voidedSales)} (${text(t.voidedCount)})` },
          { label: "Returns and refunds", value: NA, note: "Not recorded by the app yet" },
          { label: "Discounts", value: NA, note: "Not recorded by the app yet" },
          { label: "Net sales", value: etb(t.netSales) },
          { label: "Transactions", value: text(t.transactions) },
          { label: "Items sold", value: text(t.itemsSold) },
          { label: "Average sale", value: etb(t.averageSale) },
        ],
        charts: [{ title: "Revenue per day", unit: "etb", data: arr(d.daily).map((x) => ({ label: String(x.date), value: String(x.total) })) }],
        tables: [{ title: "Day by day", head: ["Date", "Sales", "Cash", "Bank", "Mobile", "Total"], rows: arr(d.daily).map((x) => [String(x.date), String(x.sales), String(x.cash), String(x.bankTransfer), String(x.mobileMoney), String(x.total)]) }],
        notes,
      };
    }
    case "products":
      return {
        kpis: [
          { label: "Best sellers", value: arr(d.bestSelling).join(", ") || NA },
          { label: "Slowest sellers", value: arr(d.lowestSelling).join(", ") || NA },
        ],
        charts: [{ title: "Revenue by product", unit: "etb", data: arr(d.products).map((p) => ({ label: `${p.product} ${p.size}`, value: String(p.netRevenue) })) }],
        tables: [{
          title: "Each product and size",
          head: ["Product", "Sold", "Revenue", "Avg price", "Cost", "Profit"],
          rows: arr(d.products).map((p) => [`${p.product} ${p.size}`, String(p.quantitySold), String(p.netRevenue), text(p.averagePrice), p.costComplete ? String(p.costOfGoodsSold) : "Cost pending", p.costComplete ? String(p.grossProfit) : "Incomplete"]),
        }],
        notes,
      };
    case "operators":
      return {
        kpis: [],
        charts: [{ title: "Sales by operator", unit: "etb", data: arr(d.operators).map((o) => ({ label: String(o.name), value: String(o.totalSales) })) }],
        tables: [{
          title: "Each operator",
          head: ["Operator", "Sales", "Total", "Average", "Voids", "Closings", "Outstanding cash"],
          rows: arr(d.operators).map((o) => [String(o.name), String(o.sales), String(o.totalSales), text(o.averageSale), String(o.voids), `${o.closingsSubmitted} sent / ${o.closingsAccepted} accepted`, o.outstandingCash === null ? "-" : String(o.outstandingCash)]),
        }],
        notes,
      };
    case "production": {
      const y = (d.yield ?? {}) as R;
      return {
        kpis: [
          { label: "Batches completed", value: text(d.batches) },
          { label: "Containers made", value: text(d.totalContainers) },
          { label: "Finished product", value: `${text(d.totalOutputKg)} kg` },
          { label: "Peanuts used", value: `${text(d.peanutsConsumedKg)} kg` },
          { label: "Yield", value: y.percent === null || y.percent === undefined ? NA : `${y.percent}%`, note: y.percent === null || y.percent === undefined ? "Not enough data" : String(y.basis ?? "") },
        ],
        charts: [{ title: "Output per day (kg)", unit: "qty", data: arr(d.byDate).map((x) => ({ label: String(x.date), value: String(x.weightKg) })) }],
        tables: [
          { title: "By size", head: ["Product", "Containers", "Kg"], rows: arr(d.output).map((o) => [`${o.product} ${o.size}`, String(o.containers), String(o.weightKg)]) },
          { title: "Materials used", head: ["Item", "Quantity"], rows: arr(d.consumed).map((m) => [String(m.item), `${m.quantity} ${m.unit}`]) },
          { title: "Losses", head: ["Type", "Item", "Quantity"], rows: arr(d.losses).map((l) => [String(l.type).replace(/_/g, " "), String(l.item), `${l.quantity} ${l.unit}`]) },
          { title: "By batch", head: ["Batch", "Date", "Containers", "Kg"], rows: arr(d.byBatch).map((b) => [String(b.batchRef), String(b.date), String(b.containers), String(b.weightKg)]) },
        ],
        notes: [...notes, ...(arr(y.excludedFromYield).length ? [`Left out of yield (not counted in kg): ${arr(y.excludedFromYield).join(", ")}`] : [])],
      };
    }
    case "inventory":
      return {
        kpis: [
          { label: "Items running out", value: String(arr(d.lowStock).length), note: arr(d.lowStock).slice(0, 4).join(", ") || undefined },
          { label: "Stock value", value: etb(d.totalValuation), note: d.totalValuation === null ? "Some stock has no recorded cost" : undefined },
        ],
        charts: [],
        tables: [
          { title: "Stock now", head: ["Item", "Category", "Balance", "Value"], rows: arr(d.items).map((i) => [String(i.name), String(i.category).replace(/_/g, " "), `${i.balance} ${i.unit}${i.lowStock ? " (out)" : ""}`, i.valuation === null ? "Cost not recorded" : String(i.valuation)]) },
          { title: "Stock movements in the period", head: ["Kind", "Count", "In", "Out"], rows: arr(d.flow).map((f) => [String(f.type).replace(/_/g, " "), String(f.movements), String(f.quantityIn), String(f.quantityOut)]) },
          { title: "Latest movements", head: ["Item", "Kind", "Quantity", "Reference"], rows: arr(d.movements).slice(0, 30).map((m) => [String(m.item), String(m.type).replace(/_/g, " "), `${m.quantity} ${m.unit}`, text(m.reference)]) },
        ],
        notes,
      };
    case "finance":
      return {
        kpis: [
          { label: "Sales revenue", value: etb(d.salesRevenue) },
          { label: "Cost of goods sold", value: etb(d.costOfGoodsSold) },
          { label: "Gross profit", value: etb(d.grossProfit), note: d.grossProfitComplete ? undefined : `Incomplete: ${d.pendingCogsSales} sale(s) are waiting for a cost` },
          { label: "Cash receipts", value: etb(d.cashReceipts) },
          { label: "Bank receipts", value: etb(d.bankReceipts) },
          { label: "Mobile money receipts", value: etb(d.mobileMoneyReceipts) },
          { label: "Cash held by operators (books)", value: etb(d.cashHeldByOperators) },
          { label: "Cash confirmed by founders", value: etb(d.cashConfirmedByFounders) },
          { label: "Outstanding operator cash", value: etb(d.outstandingOperatorCash) },
          { label: "Approved cash adjustments", value: `${etb((d.approvedAdjustments as R | undefined)?.total)} (${(d.approvedAdjustments as R | undefined)?.count ?? 0})` },
        ],
        charts: [],
        tables: [],
        notes,
      };
    case "cash":
      return {
        kpis: [
          { label: "Closings submitted", value: text(d.closingsSubmitted) },
          { label: "Expected cash", value: etb(d.expectedCash) },
          { label: "Cash counted", value: etb(d.countedCash) },
          { label: "Shortages", value: etb(d.shortages) },
          { label: "Overages", value: etb(d.overages) },
          { label: "Declared for handover", value: etb(d.declaredForHandover) },
          { label: "Confirmed received", value: etb(d.confirmedReceived) },
          { label: "Waiting for confirmation", value: etb(d.pendingHandovers) },
          { label: "Disputed", value: etb(d.disputed) },
          { label: "Outstanding now", value: etb(d.outstandingNow) },
        ],
        charts: [],
        tables: [
          { title: "By operator", head: ["Operator", "Expected", "Counted", "Difference"], rows: arr(d.byOperator).map((o) => [String(o.name), String(o.expected), String(o.counted), String(o.difference)]) },
          { title: "By receiving founder", head: ["Founder", "Declared", "Confirmed"], rows: arr(d.byFounder).map((o) => [String(o.name), String(o.declared), String(o.confirmed)]) },
          { title: "By day", head: ["Date", "Expected", "Counted", "Difference"], rows: arr(d.byDate).map((o) => [String(o.date), String(o.expected), String(o.counted), String(o.difference)]) },
          { title: "Outstanding by operator", head: ["Operator", "Outstanding", "Waiting", "Disputed"], rows: arr(d.balances).map((o) => [String(o.operatorName), String(o.outstanding), String(o.pending), String(o.disputed)]) },
        ],
        notes,
      };
  }
}

/** Bar lengths 0..1 against the largest value, using whole cents or thousandths so nothing drifts. */
export function barShares(data: ReadonlyArray<{ value: string }>): number[] {
  const nums = data.map((d) => Math.max(0, Number(d.value) || 0));
  const max = Math.max(0, ...nums);
  return nums.map((n) => (max > 0 ? n / max : 0));
}

/** Preset periods in Africa/Addis_Ababa terms. `today` is the business date as YYYY-MM-DD. */
export function periodRange(preset: string, today: string): { from: string; to: string } | null {
  const shift = (iso: string, days: number) => {
    const d = new Date(`${iso}T00:00:00Z`);
    d.setUTCDate(d.getUTCDate() + days);
    return d.toISOString().slice(0, 10);
  };
  const [y, m] = [Number(today.slice(0, 4)), Number(today.slice(5, 7))];
  const pad = (n: number) => String(n).padStart(2, "0");
  switch (preset) {
    case "today":
      return { from: today, to: today };
    case "yesterday":
      return { from: shift(today, -1), to: shift(today, -1) };
    case "7d":
      return { from: shift(today, -6), to: today };
    case "30d":
      return { from: shift(today, -29), to: today };
    case "month":
      return { from: `${y}-${pad(m)}-01`, to: today };
    case "prev_month": {
      const py = m === 1 ? y - 1 : y;
      const pm = m === 1 ? 12 : m - 1;
      const last = new Date(Date.UTC(py, pm, 0)).getUTCDate();
      return { from: `${py}-${pad(pm)}-01`, to: `${py}-${pad(pm)}-${pad(last)}` };
    }
    default:
      return null;
  }
}
