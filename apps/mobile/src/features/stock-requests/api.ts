import { useEffect } from "react";
import { useAuth } from "@/features/auth/AuthProvider";
import { useBusinessResource } from "@/features/dashboard/use-business-resource";
import { businessBase, sendOrQueue } from "@/features/procurement/api";
import type { AuthorizedRequest } from "@/features/expenses/expenses-api";
import { requestDraftStore } from "@/features/stock-requests/draft-store";
import {
  buildRequestCall,
  parseHistory,
  parseRequestDetail,
  parseRequestList,
  parseRequestableItems,
  parseSummary,
  type RequestBody,
} from "@/features/stock-requests/model";
import { ApiClientError } from "@/services/api-client";

const root = (b: string) => `${businessBase(b)}/stock-requests`;
const one = (b: string, id: string) => `${root(b)}/${encodeURIComponent(id)}`;

export const stockPaths = {
  base: root,
  summary: (b: string) => `${root(b)}/summary`,
  items: (b: string) => `${root(b)}/items`,
  history: (b: string) => `${root(b)}/history`,
  one,
  cancel: (b: string, id: string) => `${one(b, id)}/cancel`,
  decision: (b: string, id: string) => `${one(b, id)}/decision`,
  fulfill: (b: string, id: string) => `${one(b, id)}/fulfill`,
  confirm: (b: string, id: string, fulfillmentId: string) => `${one(b, id)}/fulfillments/${encodeURIComponent(fulfillmentId)}/confirm`,
};

function useBusinessId(): string | null {
  return useAuth().activeMembership?.businessId ?? null;
}

export function useRequestSummary(reloadToken = 0) {
  const b = useBusinessId();
  return useBusinessResource(b ? stockPaths.summary(b) : null, parseSummary, reloadToken);
}

export function useRequestableItems(reloadToken = 0) {
  const b = useBusinessId();
  return useBusinessResource(b ? stockPaths.items(b) : null, parseRequestableItems, reloadToken);
}

/** The status filter is applied on AKA LOZI; searching by text is done on the phone, so it also works offline. */
export function useRequests(status: string | null, reloadToken = 0) {
  const b = useBusinessId();
  const params = new URLSearchParams({ limit: "100" });
  if (status) params.set("status", status);
  return useBusinessResource(b ? `${stockPaths.base(b)}?${params.toString()}` : null, parseRequestList, reloadToken);
}

export function useRequest(requestId: string | null, reloadToken = 0) {
  const b = useBusinessId();
  return useBusinessResource(b && requestId ? stockPaths.one(b, requestId) : null, parseRequestDetail, reloadToken);
}

export function useRequestHistory(kind: string | null, reloadToken = 0) {
  const b = useBusinessId();
  const params = new URLSearchParams({ limit: "100" });
  if (kind) params.set("kind", kind);
  return useBusinessResource(b ? `${stockPaths.history(b)}?${params.toString()}` : null, parseHistory, reloadToken);
}

/** Loads the draft saved on this phone for the signed-in user. */
export function useLoadRequestDraft(): void {
  const { state } = useAuth();
  const userId = state.status === "signedIn" ? state.account.user.id : null;
  useEffect(() => {
    if (userId) void requestDraftStore.load(userId);
  }, [userId]);
}

/**
 * Sends the request now when AKA LOZI can be reached; otherwise keeps it on this phone to be
 * sent later. A kept request is NOT sent. If AKA LOZI answers and refuses, the error is thrown
 * and the draft stays on the phone.
 */
export function submitRequest(request: AuthorizedRequest, businessId: string, body: RequestBody) {
  const { call, display } = buildRequestCall(businessId, body);
  return sendOrQueue<{ request: unknown; replayed: boolean }>(request, call, display);
}

export function describeStockError(error: unknown): string {
  if (error instanceof ApiClientError) {
    if (error.isConnectivityError) return "You're offline. Connect to the internet to do this.";
    if (error.status === 403) return "Your role doesn't allow this.";
    return error.message.replace(/^(Conflict|Forbidden|Not found|Validation error):\s*/i, "");
  }
  return "That didn't work. Please try again.";
}
