import { useAuth } from "@/features/auth/AuthProvider";
import { useBusinessResource } from "@/features/dashboard/use-business-resource";
import { businessBase } from "@/features/procurement/api";
import type { AuthorizedRequest } from "@/features/expenses/expenses-api";
import type { Section } from "@/features/reports/present";

export interface ReportFilters {
  from: string;
  to: string;
  operatorId?: string | null;
  productId?: string | null;
  paymentMethod?: string | null;
  category?: string | null;
}

export function reportPath(businessId: string, section: Section, f: ReportFilters, extra: Record<string, string> = {}): string {
  const p = new URLSearchParams({ from: f.from, to: f.to });
  if (f.operatorId) p.set("operatorId", f.operatorId);
  if (f.productId) p.set("productId", f.productId);
  if (f.paymentMethod) p.set("paymentMethod", f.paymentMethod);
  if (f.category) p.set("category", f.category);
  for (const [k, v] of Object.entries(extra)) p.set(k, v);
  return `${businessBase(businessId)}/reports/${section}?${p.toString()}`;
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Report = Record<string, any>;
const parseReport = (payload: unknown): Report => {
  if (typeof payload !== "object" || payload === null || Array.isArray(payload)) {
    const error = new Error("AKA LOZI sent an unexpected report.");
    error.name = "InvalidPayloadError";
    throw error;
  }
  return payload as Report;
};

/** Reports are calculated by AKA LOZI. The last one loaded is kept so it can be shown offline, labelled with when it was saved. */
export function useReport(section: Section, filters: ReportFilters, reload = 0) {
  const businessId = useAuth().activeMembership?.businessId ?? null;
  return useBusinessResource(businessId ? reportPath(businessId, section, filters) : null, parseReport, reload);
}

/** The same report as a file, built by AKA LOZI with the same filters. Needs a live connection, so a stale copy is never exported. */
export function fetchExport(request: AuthorizedRequest, businessId: string, section: Section, filters: ReportFilters) {
  return request<{ fileName: string; body: string }>(reportPath(businessId, section, filters, { format: "csv-json" }), { method: "GET" });
}

export interface SaleRecord {
  id: string;
  saleRef: string;
  date: string;
  paymentMethod: string;
  status: string;
  total: string;
  operator: string | null;
}

function parseRecords(payload: unknown): SaleRecord[] {
  const r = parseReport(payload);
  if (!Array.isArray(r.records)) throw new Error("AKA LOZI sent an unexpected report.");
  return (r.records as SaleRecord[]).map((x) => ({ id: String(x.id), saleRef: String(x.saleRef), date: String(x.date), paymentMethod: String(x.paymentMethod), status: String(x.status), total: String(x.total), operator: x.operator ?? null }));
}

/** The individual sales behind the sales figures. */
export function useSalesRecords(from: string, to: string, reload = 0) {
  const businessId = useAuth().activeMembership?.businessId ?? null;
  return useBusinessResource(businessId ? reportPath(businessId, "sales", { from, to }, { view: "records", limit: "100" }) : null, parseRecords, reload);
}
