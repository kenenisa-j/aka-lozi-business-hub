import { useMemo } from "react";
import { useBusinessResource } from "@/features/dashboard/use-business-resource";
import { parseBusinessMembersEnvelope } from "@/features/approvals/parsers";
import { useOutbox, type OutboxEntry } from "@/offline/outbox";
import { procurementPaths } from "@/features/procurement/api";
import { parsePurchaseOrderList } from "@/features/procurement/parsers";

/** Founder/member display names for the active business. */
export function useMemberNames(businessId: string | null, reloadToken: number) {
  const members = useBusinessResource(
    businessId ? `/api/businesses/${encodeURIComponent(businessId)}` : null,
    parseBusinessMembersEnvelope,
    reloadToken,
  );
  return useMemo(() => {
    const map = new Map<string, string>(
      members.state.status === "ready"
        ? members.state.data.map((m) => [m.userId, m.fullName])
        : [],
    );
    return (id: string) => map.get(id) ?? "A founder";
  }, [members.state]);
}

export function usePurchaseOrders(businessId: string | null, reloadToken: number) {
  return useBusinessResource(
    businessId ? procurementPaths.orders(businessId) : null,
    parsePurchaseOrderList,
    reloadToken,
  );
}

/** Procurement actions saved on this phone that haven't reached AKA LOZI yet. */
export function useWaitingProcurement(businessId: string | null): {
  all: OutboxEntry[];
  forOrder: (purchaseOrderId: string) => OutboxEntry[];
  newRequests: OutboxEntry[];
} {
  const { entries } = useOutbox();
  return useMemo(() => {
    const all = entries.filter(
      (e) =>
        e.operation.kind === "api.call" &&
        e.operation.businessId === businessId &&
        e.operation.tag.startsWith("procurement."),
    );
    return {
      all,
      newRequests: all.filter(
        (e) => e.operation.kind === "api.call" && e.operation.tag === "procurement.request",
      ),
      forOrder: (id: string) =>
        all.filter((e) => e.operation.kind === "api.call" && e.operation.refId === id),
    };
  }, [entries, businessId]);
}
