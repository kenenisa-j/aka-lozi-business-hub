import { useEffect } from "react";
import { useAuth } from "@/features/auth/AuthProvider";
import { useBusinessResource } from "@/features/dashboard/use-business-resource";
import { businessBase, sendOrQueue } from "@/features/procurement/api";
import type { AuthorizedRequest } from "@/features/expenses/expenses-api";
import { draftStore } from "@/features/production/draft-store";
import {
  buildBatchCall,
  parseBatchDetail,
  parseBatchList,
  parseMaterials,
  parseSummary,
  type BatchBody,
} from "@/features/production/model";
import { ApiClientError } from "@/services/api-client";

export const productionPaths = {
  base: (b: string) => `${businessBase(b)}/production`,
  summary: (b: string) => `${businessBase(b)}/production/summary`,
  materials: (b: string) => `${businessBase(b)}/production/materials`,
  one: (b: string, id: string) => `${businessBase(b)}/production/${encodeURIComponent(id)}`,
  reverse: (b: string, id: string) => `${businessBase(b)}/production/${encodeURIComponent(id)}/reverse`,
};

function useBusinessId(): string | null {
  return useAuth().activeMembership?.businessId ?? null;
}

export function useProductionSummary(reloadToken = 0) {
  const b = useBusinessId();
  return useBusinessResource(b ? productionPaths.summary(b) : null, parseSummary, reloadToken);
}

export function useProductionMaterials(reloadToken = 0) {
  const b = useBusinessId();
  return useBusinessResource(b ? productionPaths.materials(b) : null, parseMaterials, reloadToken);
}

export interface HistoryQuery {
  q?: string;
  status?: string;
  from?: string;
  to?: string;
  productId?: string;
}

export function useBatches(query: HistoryQuery, reloadToken = 0) {
  const b = useBusinessId();
  const params = new URLSearchParams({ limit: "100" });
  // Filtering by text, dates and status is done on the phone too, so history also works offline.
  if (query.productId) params.set("productId", query.productId);
  return useBusinessResource(b ? `${productionPaths.base(b)}?${params.toString()}` : null, parseBatchList, reloadToken);
}

export function useBatch(batchId: string | null, reloadToken = 0) {
  const b = useBusinessId();
  return useBusinessResource(b && batchId ? productionPaths.one(b, batchId) : null, parseBatchDetail, reloadToken);
}

/** Loads the draft saved on this phone for the signed-in user. */
export function useLoadDraft(): void {
  const { state } = useAuth();
  const userId = state.status === "signedIn" ? state.account.user.id : null;
  useEffect(() => {
    if (userId) void draftStore.load(userId);
  }, [userId]);
}

/**
 * Completes (or saves as a draft) now when AKA LOZI can be reached; otherwise keeps it
 * on this phone to be sent later. A kept batch is NOT completed. If AKA LOZI answers and
 * refuses (for example not enough stock) nothing changes there and the error is thrown.
 */
export function submitBatch(request: AuthorizedRequest, businessId: string, body: BatchBody) {
  const { call, display } = buildBatchCall(businessId, body);
  return sendOrQueue<{ batch: unknown; replayed: boolean }>(request, call, display);
}

export function describeProductionError(error: unknown): string {
  if (error instanceof ApiClientError) {
    if (error.isConnectivityError) return "You're offline. Connect to the internet to do this.";
    if (error.status === 403) return "Your role doesn't allow this.";
    return error.message.replace(/^(Conflict|Forbidden|Not found|Validation error):\s*/i, "");
  }
  return "That didn't work. Please try again.";
}
