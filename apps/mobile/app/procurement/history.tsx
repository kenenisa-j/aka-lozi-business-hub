import { useEffect, useMemo, useState } from "react";
import { Pressable, StyleSheet, Text, TextInput, View } from "react-native";
import { useRouter } from "expo-router";
import { Ionicons } from "@expo/vector-icons";
import {
  BrandHeader,
  EmptyState,
  ErrorState,
  LoadingState,
  ScreenContainer,
} from "@/components/ui";
import { useSafeBack } from "@/hooks/use-safe-back";
import { useAuth } from "@/features/auth/AuthProvider";
import { procurementPaths, splitNotes } from "@/features/procurement/api";
import { Chips, OrderRow, ScreenHeading, procurementStyles } from "@/features/procurement/components";
import { useMemberNames, usePurchaseOrders } from "@/features/procurement/hooks";
import type { GoodsReceiptRecord, PurchaseOrderStatus } from "@/features/procurement/model";
import { parseSupplierHistory } from "@/features/procurement/parsers";
import { useFocusReload, useProcurementContext } from "@/features/procurement/state";
import { formatDate } from "@/lib/format";
import { colors, radius, spacing, typography } from "@/theme";

type Filter = "all" | "pending" | "approved" | "delivered" | "rejected";
const FILTERS: readonly { id: Filter; label: string; statuses: PurchaseOrderStatus[] | null }[] = [
  { id: "all", label: "All", statuses: null },
  { id: "pending", label: "Pending", statuses: ["pending_approval"] },
  { id: "approved", label: "Approved", statuses: ["approved", "partially_received"] },
  { id: "delivered", label: "Delivered", statuses: ["received"] },
  { id: "rejected", label: "Rejected / cancelled", statuses: ["rejected", "cancelled"] },
];

type View_ = "records" | "deliveries";

/** Page 34 — Procurement History: every request/order, plus recorded deliveries. */
export default function ProcurementHistoryScreen() {
  const router = useRouter();
  const goBack = useSafeBack("/procurement");
  const { businessId } = useProcurementContext();
  const { cachedRequest } = useAuth();
  const [reloadToken, reload] = useFocusReload();
  const orders = usePurchaseOrders(businessId, reloadToken);
  const nameOf = useMemberNames(businessId, reloadToken);
  const [filter, setFilter] = useState<Filter>("all");
  const [query, setQuery] = useState("");
  const [tab, setTab] = useState<View_>("records");
  type Loaded =
    | { key: string; status: "error" }
    | { key: string; status: "ready"; rows: (GoodsReceiptRecord & { supplierName: string })[] };
  const [loaded, setLoaded] = useState<Loaded | null>(null);

  const supplierIds = useMemo(
    () =>
      orders.state.status === "ready"
        ? [...new Set(orders.state.data.map((r) => r.purchaseOrder.supplierId).filter((id): id is string => Boolean(id)))]
        : [],
    [orders.state],
  );

  // Delivery records come from each supplier's transaction history.
  useEffect(() => {
    if (tab !== "deliveries" || !businessId) return;
    let active = true;
    const key = `${supplierIds.join(",")}#${reloadToken}`;
    Promise.all(
      supplierIds.map((id) =>
        cachedRequest(procurementPaths.supplierHistory(businessId, id)).then(({ payload }) =>
          parseSupplierHistory(payload),
        ),
      ),
    )
      .then((histories) => {
        if (!active) return;
        const rows = histories
          .flatMap((h) => h.goodsReceipts.map((r) => ({ ...r, supplierName: h.supplier.name })))
          .sort((a, b) => (a.receiptDate < b.receiptDate ? 1 : -1));
        setLoaded({ key, status: "ready", rows });
      })
      .catch(() => {
        if (active) setLoaded({ key, status: "error" });
      });
    return () => {
      active = false;
    };
  }, [tab, businessId, supplierIds, cachedRequest, reloadToken]);

  const q = query.trim().toLowerCase();
  const deliveriesKey = `${supplierIds.join(",")}#${reloadToken}`;
  const deliveries: Loaded | { status: "loading" } =
    loaded && loaded.key === deliveriesKey ? loaded : { status: "loading" };

  return (
    <ScreenContainer contentStyle={styles.content}>
      <BrandHeader onBack={goBack} />
      <ScreenHeading title="Procurement History" subtitle="All purchase requests, orders and deliveries" />

      <View style={styles.tabs}>
        {(["records", "deliveries"] as const).map((t) => (
          <Pressable
            key={t}
            onPress={() => setTab(t)}
            accessibilityRole="tab"
            accessibilityState={{ selected: tab === t }}
            style={[styles.tab, tab === t && styles.tabActive]}
          >
            <Text style={[styles.tabText, tab === t && styles.tabTextActive]}>
              {t === "records" ? "Requests & orders" : "Deliveries"}
            </Text>
          </Pressable>
        ))}
      </View>

      <View style={styles.search}>
        <Ionicons name="search" size={18} color={colors.textMuted} />
        <TextInput
          value={query}
          onChangeText={setQuery}
          placeholder={tab === "records" ? "Search reference, title or supplier" : "Search order or supplier"}
          placeholderTextColor={colors.textMuted}
          style={styles.searchInput}
          accessibilityLabel="Search procurement history"
        />
      </View>

      {tab === "records" ? <Chips<Filter> options={FILTERS} value={filter} onChange={setFilter} /> : null}

      {orders.state.status === "loading" ? (
        <LoadingState message="Loading history..." />
      ) : orders.state.status === "forbidden" ? (
        <EmptyState icon="lock-closed-outline" title="Access restricted" description={orders.state.message} />
      ) : orders.state.status === "error" ? (
        <ErrorState message={orders.state.message} onRetry={reload} />
      ) : tab === "records" ? (
        (() => {
          const statuses = FILTERS.find((f) => f.id === filter)?.statuses ?? null;
          const rows = orders.state.data.filter((r) => {
            if (statuses && !statuses.includes(r.purchaseOrder.status)) return false;
            if (!q) return true;
            const title = splitNotes(r.purchaseOrder.notes).title ?? "";
            return (
              r.purchaseOrder.orderNumber.toLowerCase().includes(q) ||
              r.supplierName.toLowerCase().includes(q) ||
              title.toLowerCase().includes(q)
            );
          });
          return rows.length === 0 ? (
            <EmptyState
              icon="time-outline"
              title="Nothing found"
              description={q || filter !== "all" ? "Try another search or filter." : "No procurement records yet."}
            />
          ) : (
            <View style={procurementStyles.list}>
              {rows.map((r) => (
                <OrderRow
                  key={r.purchaseOrder.id}
                  order={r.purchaseOrder}
                  supplierName={r.supplierName}
                  asRequest={r.purchaseOrder.status === "pending_approval" || r.purchaseOrder.status === "rejected"}
                  onPress={() =>
                    router.push({
                      pathname: "/procurement/order/[purchaseOrderId]",
                      params: { purchaseOrderId: r.purchaseOrder.id },
                    })
                  }
                />
              ))}
            </View>
          );
        })()
      ) : deliveries.status === "ready" ? (
        (() => {
          const rows = deliveries.rows.filter(
            (d) => !q || d.orderNumber.toLowerCase().includes(q) || d.supplierName.toLowerCase().includes(q),
          );
          return rows.length === 0 ? (
            <EmptyState icon="cube-outline" title="No deliveries recorded" description="Deliveries appear here once a founder records goods received." />
          ) : (
            <View style={procurementStyles.list}>
              {rows.map((d) => (
                <Pressable
                  key={d.id}
                  onPress={() =>
                    router.push({
                      pathname: "/procurement/order/[purchaseOrderId]",
                      params: { purchaseOrderId: d.purchaseOrderId },
                    })
                  }
                  accessibilityRole="button"
                  style={styles.delivery}
                >
                  <View style={styles.deliveryIcon}>
                    <Ionicons name="cube" size={18} color={colors.success} />
                  </View>
                  <View style={styles.flex}>
                    <Text style={styles.deliveryTitle}>
                      {d.orderNumber} · {d.supplierName}
                    </Text>
                    <Text style={procurementStyles.muted}>
                      Received {formatDate(d.receiptDate)}
                      {d.receivedByUserId ? ` by ${nameOf(d.receivedByUserId)}` : ""}
                    </Text>
                  </View>
                  <Ionicons name="chevron-forward" size={18} color={colors.textMuted} />
                </Pressable>
              ))}
            </View>
          );
        })()
      ) : deliveries.status === "error" ? (
        <ErrorState message="Delivery records couldn't be loaded." onRetry={reload} />
      ) : (
        <LoadingState message="Loading deliveries..." />
      )}
    </ScreenContainer>
  );
}

const styles = StyleSheet.create({
  content: { gap: spacing.lg },
  flex: { flex: 1 },
  tabs: {
    flexDirection: "row",
    padding: 4,
    borderRadius: radius.lg,
    backgroundColor: colors.surfaceMuted,
  },
  tab: { flex: 1, alignItems: "center", paddingVertical: spacing.sm, borderRadius: radius.md },
  tabActive: { backgroundColor: colors.surface },
  tabText: { ...typography.label, color: colors.textSecondary },
  tabTextActive: { color: colors.brandPrimary },
  search: {
    flexDirection: "row",
    alignItems: "center",
    gap: spacing.sm,
    paddingHorizontal: spacing.md,
    borderRadius: radius.lg,
    borderWidth: 1,
    borderColor: colors.border,
    backgroundColor: colors.surface,
  },
  searchInput: { ...typography.body, color: colors.textPrimary, flex: 1, paddingVertical: spacing.sm },
  delivery: {
    flexDirection: "row",
    alignItems: "center",
    gap: spacing.md,
    padding: spacing.md,
    borderRadius: radius.lg,
    borderWidth: 1,
    borderColor: colors.border,
    backgroundColor: colors.surface,
  },
  deliveryIcon: {
    width: 36,
    height: 36,
    borderRadius: radius.md,
    backgroundColor: colors.successSoft,
    alignItems: "center",
    justifyContent: "center",
  },
  deliveryTitle: { ...typography.bodyMedium, color: colors.textPrimary },
});
