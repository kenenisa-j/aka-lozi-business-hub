import { useBusinessResource } from "@/features/dashboard/use-business-resource";
import { useAuth } from "@/features/auth/AuthProvider";
import { businessBase, sendOrQueue } from "@/features/procurement/api";
import type { AuthorizedRequest } from "@/features/expenses/expenses-api";
import {
  buildSaleCall,
  parseSaleDetail,
  parseSales,
  parseTodaySummary,
  type SaleBody,
} from "@/features/sales/sale-model";
import {
  parseOperatorInvites,
  parseSalesOperators,
  parseSellableProducts,
} from "@/features/sales/model";
import { ApiClientError } from "@/services/api-client";

export const salesPaths = {
  products: (b: string) => `${businessBase(b)}/products`,
  product: (b: string, id: string) => `${businessBase(b)}/products/${encodeURIComponent(id)}`,
  prices: (b: string, id: string) => `${businessBase(b)}/products/${encodeURIComponent(id)}/prices`,
  invites: (b: string) => `${businessBase(b)}/operator-invites`,
  invite: (b: string, id: string) => `${businessBase(b)}/operator-invites/${encodeURIComponent(id)}`,
  operators: (b: string) => `${businessBase(b)}/sales-operators`,
  operator: (b: string, userId: string) => `${businessBase(b)}/sales-operators/${encodeURIComponent(userId)}`,
  acceptInvite: "/api/v1/operator-invites/accept",
};

/** The business's products and their current prices (cached for offline use). */
export function useProducts(reloadToken = 0) {
  const { activeMembership } = useAuth();
  const businessId = activeMembership?.businessId ?? null;
  return useBusinessResource(
    businessId ? salesPaths.products(businessId) : null,
    parseSellableProducts,
    reloadToken,
  );
}

export function useOperatorInvites(reloadToken = 0) {
  const { activeMembership } = useAuth();
  const businessId = activeMembership?.businessId ?? null;
  return useBusinessResource(
    businessId ? salesPaths.invites(businessId) : null,
    parseOperatorInvites,
    reloadToken,
  );
}

export function useSalesOperators(reloadToken = 0) {
  const { activeMembership } = useAuth();
  const businessId = activeMembership?.businessId ?? null;
  return useBusinessResource(
    businessId ? salesPaths.operators(businessId) : null,
    parseSalesOperators,
    reloadToken,
  );
}

/** Plain words for the problems a founder or operator can run into here. */
export function describeSalesError(error: unknown): string {
  if (error instanceof ApiClientError) {
    if (error.isConnectivityError) return "You're offline. Connect to the internet to do this.";
    if (error.status === 403) return "Only the founders can do this.";
    return error.message.replace(/^(Conflict|Forbidden|Not found|Validation error):\s*/i, "");
  }
  return "That didn't work. Please try again.";
}

// ------------------------------------------------------------------- sales

export const saleRoutes = {
  list: (b: string) => `${businessBase(b)}/sales`,
  today: (b: string) => `${businessBase(b)}/sales/today`,
  one: (b: string, id: string) => `${businessBase(b)}/sales/${encodeURIComponent(id)}`,
};

/** The operator's own confirmed sales, newest first (kept on the phone for offline use). */
export function useMySales(reloadToken = 0) {
  const { activeMembership } = useAuth();
  const businessId = activeMembership?.businessId ?? null;
  return useBusinessResource(
    businessId ? `${saleRoutes.list(businessId)}?limit=100` : null,
    parseSales,
    reloadToken,
  );
}

export function useTodaySummary(reloadToken = 0) {
  const { activeMembership } = useAuth();
  const businessId = activeMembership?.businessId ?? null;
  return useBusinessResource(
    businessId ? saleRoutes.today(businessId) : null,
    parseTodaySummary,
    reloadToken,
  );
}

export function useSaleDetail(saleId: string | null, reloadToken = 0) {
  const { activeMembership } = useAuth();
  const businessId = activeMembership?.businessId ?? null;
  return useBusinessResource(
    businessId && saleId ? saleRoutes.one(businessId, saleId) : null,
    parseSaleDetail,
    reloadToken,
  );
}

/**
 * Confirms a sale now when AKA LOZI can be reached; otherwise keeps it on this
 * phone to be sent later. A kept sale is NOT confirmed. If AKA LOZI answers
 * and refuses (for example not enough stock) nothing is saved and the error is
 * thrown, so the operator can fix the sale.
 */
export function submitSale(
  request: AuthorizedRequest,
  input: { businessId: string; body: SaleBody; itemCount: number; total: string },
) {
  const { call, display } = buildSaleCall(input.businessId, input.body, input.itemCount, input.total);
  return sendOrQueue<{ sale: unknown; replayed: boolean }>(request, call, display);
}
