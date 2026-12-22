import { NA, barShares, group, periodRange, presentReport } from "@/features/reports/present";

describe("figures are shown as AKA LOZI sent them", () => {
  it("groups thousands without touching the decimals", () => {
    expect(group("1234567.50")).toBe("1,234,567.50");
    expect(group("-950.00")).toBe("-950.00");
    expect(group("12")).toBe("12");
  });

  it("a missing figure is 'Not available', never zero", () => {
    const p = presentReport("sales", { totals: { grossSales: "3500.00", voidedSales: "300.00", voidedCount: 1, returns: null, discounts: null, netSales: "3500.00", transactions: 3, itemsSold: "35", averageSale: null }, daily: [] });
    const byLabel = Object.fromEntries(p.kpis.map((k) => [k.label, k.value]));
    expect(byLabel["Gross sales"]).toBe("3,500.00 ETB");
    expect(byLabel["Returns and refunds"]).toBe(NA);
    expect(byLabel["Average sale"]).toBe(NA);
  });

  it("profit is blank, with a reason, when a cost is missing", () => {
    const p = presentReport("finance", { salesRevenue: "1000.00", costOfGoodsSold: "400.00", grossProfit: null, grossProfitComplete: false, pendingCogsSales: 2, notes: [] });
    const profit = p.kpis.find((k) => k.label === "Gross profit");
    expect(profit?.value).toBe(NA);
    expect(profit?.note).toMatch(/2 sale\(s\) are waiting for a cost/);
  });

  it("the overview leaves out founder-only sections for an operator's report", () => {
    const p = presentReport("dashboard", { kpis: { grossSales: "10.00", netSales: "10.00", completedSales: 1, productsSold: "1", averageSale: "10.00", costComplete: false }, production: null, inventory: null, cash: null, revenueOverTime: [], byPaymentMethod: [], topProducts: [], bySize: [] });
    expect(p.kpis.some((k) => k.label === "Batches made")).toBe(false);
    expect(p.kpis.find((k) => k.label === "Gross profit")?.value).toBe(NA);
  });

  it("yield says it is not available when there is not enough data", () => {
    const p = presentReport("production", { batches: 0, totalContainers: "0", totalOutputKg: "0.000", peanutsConsumedKg: "0.000", yield: { percent: null, basis: "x", excludedFromYield: [] }, output: [], consumed: [], losses: [], byDate: [], byBatch: [] });
    expect(p.kpis.find((k) => k.label === "Yield")?.value).toBe(NA);
  });
});

describe("charts and periods", () => {
  it("bar lengths are relative to the largest value", () => {
    expect(barShares([{ value: "50" }, { value: "100" }, { value: "0" }])).toEqual([0.5, 1, 0]);
    expect(barShares([])).toEqual([]);
    expect(barShares([{ value: "0" }])).toEqual([0]);
  });

  it("period presets use the business date", () => {
    expect(periodRange("today", "2026-12-19")).toEqual({ from: "2026-12-19", to: "2026-12-19" });
    expect(periodRange("yesterday", "2026-12-19")).toEqual({ from: "2026-12-18", to: "2026-12-18" });
    expect(periodRange("7d", "2026-12-19")).toEqual({ from: "2026-12-13", to: "2026-12-19" });
    expect(periodRange("30d", "2026-12-19")).toEqual({ from: "2026-11-20", to: "2026-12-19" });
    expect(periodRange("month", "2026-12-19")).toEqual({ from: "2026-12-01", to: "2026-12-19" });
    expect(periodRange("prev_month", "2026-12-19")).toEqual({ from: "2026-11-01", to: "2026-11-30" });
    expect(periodRange("prev_month", "2027-01-05")).toEqual({ from: "2026-12-01", to: "2026-12-31" });
    expect(periodRange("custom", "2026-12-19")).toBeNull();
  });
});
