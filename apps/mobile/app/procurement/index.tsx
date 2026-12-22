import { useCallback, useState } from "react";
import { Pressable, RefreshControl, StyleSheet, Text, View } from "react-native";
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
import {
  OrderRow,
  QuickAction,
  ScreenHeading,
  SectionHeader,
  StatCard,
  procurementStyles,
} from "@/features/procurement/components";
import { usePurchaseOrders, useWaitingProcurement } from "@/features/procurement/hooks";
import { requestDraftStore, useFocusReload, useProcurementContext } from "@/features/procurement/state";
import { colors, radius, spacing, typography } from "@/theme";

/** Page 27 — Procurement Overview. Every number comes from GET purchase-orders. */
export default function ProcurementOverviewScreen() {
  const router = useRouter();
  const goBack = useSafeBack("/(tabs)/more");
  const { businessId, canManage, isFounder } = useProcurementContext();
  const [reloadToken, reload] = useFocusReload();
  const [pullToken, setPullToken] = useState<number | null>(null);
  const orders = usePurchaseOrders(businessId, reloadToken);
  const waiting = useWaitingProcurement(businessId);

  const onRefresh = useCallback(() => {
    setPullToken(reloadToken + 1);
    reload();
  }, [reload, reloadToken]);
  const pulling = pullToken === reloadToken && orders.isRefreshing;

  const startRequest = () => {
    requestDraftStore.start();
    router.push("/procurement/request");
  };

  return (
    <ScreenContainer
      refreshControl={
        <RefreshControl
          refreshing={pulling}
          onRefresh={onRefresh}
          colors={[colors.brandPrimary]}
          tintColor={colors.brandPrimary}
        />
      }
    >
      <BrandHeader onBack={goBack} />
      <ScreenHeading
        title="Procurement"
        subtitle="Purchase requests, founder approvals, orders and deliveries"
      />

      <View style={styles.quickRow}>
        {canManage ? (
          <QuickAction icon="add-circle-outline" label="New request" onPress={startRequest} />
        ) : null}
        <QuickAction
          icon="people-outline"
          label="Suppliers"
          onPress={() => router.push("/procurement/suppliers")}
        />
        <QuickAction
          icon="cart-outline"
          label="Purchase orders"
          onPress={() => router.push("/procurement/orders")}
        />
        <QuickAction
          icon="time-outline"
          label="History"
          onPress={() => router.push("/procurement/history")}
        />
      </View>

      {waiting.all.length > 0 ? (
        <Pressable
          onPress={() => router.push("/sync")}
          accessibilityRole="button"
          style={styles.waitingCard}
        >
          <Ionicons name="cloud-offline-outline" size={20} color={colors.goldStrong} />
          <Text style={styles.waitingText}>
            {waiting.all.length} procurement change{waiting.all.length === 1 ? "" : "s"} saved on
            this phone, not sent yet
          </Text>
          <Ionicons name="chevron-forward" size={18} color={colors.goldStrong} />
        </Pressable>
      ) : null}

      {orders.state.status === "loading" ? (
        <LoadingState message="Loading procurement..." />
      ) : orders.state.status === "forbidden" ? (
        <EmptyState
          icon="lock-closed-outline"
          title="Access restricted"
          description={orders.state.message}
        />
      ) : orders.state.status === "error" ? (
        <ErrorState message={orders.state.message} onRetry={reload} />
      ) : (
        (() => {
          const rows = orders.state.data;
          const count = (statuses: string[]) =>
            rows.filter((r) => statuses.includes(r.purchaseOrder.status)).length;
          const pending = rows.filter((r) => r.purchaseOrder.status === "pending_approval");
          return (
            <>
              <View style={styles.stats}>
                <StatCard
                  icon="document-text-outline"
                  label="Total purchase requests"
                  value={String(rows.length)}
                  onPress={() => router.push("/procurement/history")}
                />
                <StatCard
                  icon="hourglass-outline"
                  label="Waiting for approval"
                  value={String(pending.length)}
                  tone="gold"
                  onPress={() => router.push("/procurement/approvals")}
                />
                <StatCard
                  icon="checkmark-done-outline"
                  label="Approved"
                  value={String(count(["approved", "partially_received", "received"]))}
                  tone="success"
                  onPress={() => router.push("/procurement/orders")}
                />
                <StatCard
                  icon="cube-outline"
                  label="Waiting for delivery"
                  value={String(count(["approved", "partially_received"]))}
                  tone="accent"
                  onPress={() => router.push("/procurement/orders")}
                />
              </View>

              {isFounder && pending.length > 0 ? (
                <Pressable
                  onPress={() => router.push("/procurement/approvals")}
                  accessibilityRole="button"
                  style={styles.approvalBanner}
                >
                  <Ionicons name="shield-checkmark-outline" size={20} color={colors.textOnBrand} />
                  <Text style={styles.approvalBannerText}>
                    {pending.length} request{pending.length === 1 ? "" : "s"} need founder
                    approval
                  </Text>
                  <Ionicons name="chevron-forward" size={18} color={colors.textOnBrand} />
                </Pressable>
              ) : null}

              <SectionHeader
                title="Recent activity"
                actionLabel={rows.length > 0 ? "See all" : undefined}
                onAction={() => router.push("/procurement/history")}
              />
              {rows.length === 0 ? (
                <EmptyState
                  icon="cart-outline"
                  title="No purchase requests yet"
                  description={
                    canManage
                      ? "Create the first purchase request. All three founders approve it before it becomes an order."
                      : "Purchase requests will appear here once they are created."
                  }
                  actionLabel={canManage ? "New purchase request" : undefined}
                  onAction={canManage ? startRequest : undefined}
                />
              ) : (
                <View style={procurementStyles.list}>
                  {rows.slice(0, 5).map((r) => (
                    <OrderRow
                      key={r.purchaseOrder.id}
                      order={r.purchaseOrder}
                      supplierName={r.supplierName}
                      asRequest={r.purchaseOrder.status === "pending_approval"}
                      waitingNote={
                        waiting.forOrder(r.purchaseOrder.id).length > 0
                          ? "Your action is saved on this phone, not sent yet"
                          : null
                      }
                      onPress={() =>
                        router.push({
                          pathname: "/procurement/order/[purchaseOrderId]",
                          params: { purchaseOrderId: r.purchaseOrder.id },
                        })
                      }
                    />
                  ))}
                </View>
              )}
            </>
          );
        })()
      )}
    </ScreenContainer>
  );
}

const styles = StyleSheet.create({
  quickRow: {
    flexDirection: "row",
    backgroundColor: colors.surface,
    borderRadius: radius.lg,
    borderWidth: 1,
    borderColor: colors.border,
    paddingVertical: spacing.sm,
  },
  stats: {
    flexDirection: "row",
    flexWrap: "wrap",
    gap: spacing.md,
  },
  waitingCard: {
    flexDirection: "row",
    alignItems: "center",
    gap: spacing.sm,
    padding: spacing.md,
    borderRadius: radius.lg,
    backgroundColor: colors.goldSoft,
    borderWidth: 1,
    borderColor: colors.gold,
  },
  waitingText: {
    ...typography.caption,
    color: colors.textPrimary,
    flex: 1,
  },
  approvalBanner: {
    flexDirection: "row",
    alignItems: "center",
    gap: spacing.sm,
    padding: spacing.md,
    borderRadius: radius.lg,
    backgroundColor: colors.brandPrimary,
  },
  approvalBannerText: {
    ...typography.bodyMedium,
    color: colors.textOnBrand,
    flex: 1,
  },
});
