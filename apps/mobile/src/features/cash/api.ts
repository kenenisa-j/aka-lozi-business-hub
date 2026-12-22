import { useEffect } from "react";
import { useAuth } from "@/features/auth/AuthProvider";
import { useBusinessResource } from "@/features/dashboard/use-business-resource";
import { businessBase, sendOrQueue } from "@/features/procurement/api";
import type { AuthorizedRequest } from "@/features/expenses/expenses-api";
import { closingDrafts, handoverDrafts } from "@/features/cash/drafts";
import {
  buildClosingCall,
  buildHandoverCall,
  parseBalances,
  parseCashReport,
  parseCashSummary,
  parseClosingDetail,
  parseClosingList,
  parseDayPreview,
  parseFounders,
  parseHandoverDetail,
  parseHandoverList,
  parseOverview,
  type ClosingBody,
  type HandoverBody,
} from "@/features/cash/model";
import { ApiClientError } from "@/services/api-client";

const closings = (b: string) => `${businessBase(b)}/closings`;
const handovers = (b: string) => `${businessBase(b)}/cash-handovers`;

export const cashPaths = {
  closings,
  preview: (b: string, date: string) => `${closings(b)}/preview?date=${encodeURIComponent(date)}`,
  overview: (b: string, date: string) => `${closings(b)}/overview?date=${encodeURIComponent(date)}`,
  closing: (b: string, id: string) => `${closings(b)}/${encodeURIComponent(id)}`,
  review: (b: string, id: string) => `${closings(b)}/${encodeURIComponent(id)}/review`,
  adjustment: (b: string, id: string) => `${closings(b)}/${encodeURIComponent(id)}/adjustment`,
  handovers,
  summary: (b: string) => `${handovers(b)}/summary`,
  balances: (b: string) => `${handovers(b)}/balances`,
  founders: (b: string) => `${handovers(b)}/founders`,
  report: (b: string, from: string, to: string) => `${handovers(b)}/report?from=${from}&to=${to}`,
  handover: (b: string, id: string) => `${handovers(b)}/${encodeURIComponent(id)}`,
  cancelHandover: (b: string, id: string) => `${handovers(b)}/${encodeURIComponent(id)}/cancel`,
  confirmHandover: (b: string, id: string) => `${handovers(b)}/${encodeURIComponent(id)}/confirm`,
};

const useBusinessId = () => useAuth().activeMembership?.businessId ?? null;

export function useDayPreview(date: string, reload = 0) {
  const b = useBusinessId();
  return useBusinessResource(b ? cashPaths.preview(b, date) : null, parseDayPreview, reload);
}
export function useClosingOverview(date: string, reload = 0) {
  const b = useBusinessId();
  return useBusinessResource(b ? cashPaths.overview(b, date) : null, parseOverview, reload);
}
export function useClosings(query: { status?: string; outcome?: string; from?: string; to?: string }, reload = 0) {
  const b = useBusinessId();
  const p = new URLSearchParams({ limit: "100" });
  for (const [k, v] of Object.entries(query)) if (v) p.set(k, v);
  return useBusinessResource(b ? `${closings(b)}?${p.toString()}` : null, parseClosingList, reload);
}
export function useClosing(id: string | null, reload = 0) {
  const b = useBusinessId();
  return useBusinessResource(b && id ? cashPaths.closing(b, id) : null, parseClosingDetail, reload);
}
export function useCashSummary(reload = 0) {
  const b = useBusinessId();
  return useBusinessResource(b ? cashPaths.summary(b) : null, parseCashSummary, reload);
}
export function useBalances(reload = 0) {
  const b = useBusinessId();
  return useBusinessResource(b ? cashPaths.balances(b) : null, parseBalances, reload);
}
export function useFounders(reload = 0) {
  const b = useBusinessId();
  return useBusinessResource(b ? cashPaths.founders(b) : null, parseFounders, reload);
}
export function useHandovers(status: string | null, reload = 0) {
  const b = useBusinessId();
  const p = new URLSearchParams({ limit: "100" });
  if (status) p.set("status", status);
  return useBusinessResource(b ? `${handovers(b)}?${p.toString()}` : null, parseHandoverList, reload);
}
export function useHandover(id: string | null, reload = 0) {
  const b = useBusinessId();
  return useBusinessResource(b && id ? cashPaths.handover(b, id) : null, parseHandoverDetail, reload);
}
export function useCashReport(from: string, to: string, reload = 0) {
  const b = useBusinessId();
  return useBusinessResource(b ? cashPaths.report(b, from, to) : null, parseCashReport, reload);
}

export function useLoadCashDrafts(): void {
  const { state } = useAuth();
  const userId = state.status === "signedIn" ? state.account.user.id : null;
  useEffect(() => {
    if (userId) {
      void closingDrafts.store.load(userId);
      void handoverDrafts.store.load(userId);
    }
  }, [userId]);
}

/** Sent now when AKA LOZI can be reached, otherwise kept on this phone. A kept closing is NOT submitted. */
export function submitClosing(request: AuthorizedRequest, businessId: string, body: ClosingBody) {
  const { call, display } = buildClosingCall(businessId, body);
  return sendOrQueue<{ closing: unknown; replayed: boolean }>(request, call, display);
}
export function submitHandover(request: AuthorizedRequest, businessId: string, body: HandoverBody) {
  const { call, display } = buildHandoverCall(businessId, body);
  return sendOrQueue<{ handover: unknown; replayed: boolean }>(request, call, display);
}

export function describeCashError(error: unknown): string {
  if (error instanceof ApiClientError) {
    if (error.isConnectivityError) return "You're offline. Connect to the internet to do this.";
    if (error.status === 403) return error.message.replace(/^Forbidden:\s*/i, "") || "Your role doesn't allow this.";
    return error.message.replace(/^(Conflict|Forbidden|Not found|Validation error):\s*/i, "");
  }
  return "That didn't work. Please try again.";
}
