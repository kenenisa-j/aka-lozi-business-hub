import { useState } from "react";
import { Pressable, StyleSheet, Text, View } from "react-native";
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
import { Chips, OrderRow, ScreenHeading, procurementStyles } from "@/features/procurement/components";
import { usePurchaseOrders, useWaitingProcurement } from "@/features/procurement/hooks";
import type { PurchaseOrderStatus } from "@/features/procurement/model";
import { useFocusReload, useProcurementContext } from "@/features/procurement/state";
import { colors, spacing, typography } from "@/theme";

type Filter = "all" | "awaiting" | "partial" | "delivered";
const FILTERS: readonly { id: Filter; label: string; statuses: PurchaseOrderStatus[] }[] = [
  { id: "all", label: "All orders", statuses: ["approved", "partially_received", "received", "cancelled"] },
  { id: "awaiting", label: "Awaiting delivery", statuses: ["approved"] },
  { id: "partial", label: "Partly delivered", statuses: ["partially_received"] },
  { id: "delivered", label: "Delivered", statuses: ["received"] },
];

/**
 * Page 32 — Purchase Orders. An order exists once all three founders approved
 * the purchase request (the backend has no separate "issue order" step).
 */
export default function PurchaseOrdersScreen() {
  const router = useRouter();
  const goBack = useSafeBack("/procurement");
  const { businessId, isFounder } = useProcurementContext();
  const [reloadToken, reload] = useFocusReload();
  const orders = usePurchaseOrders(businessId, reloadToken);
  const waiting = useWaitingProcurement(businessId);
  const [filter, setFilter] = useState<Filter>("all");

  return (
    <ScreenContainer contentStyle={styles.content}>
      <BrandHeader onBack={goBack} />
      <ScreenHeading
        title="Purchase Orders"
        subtitle="Requests approved by all three founders"
      />
      <Chips<Filter> options={FILTERS} value={filter} onChange={setFilter} />

      {orders.state.status === "loading" ? (
        <LoadingState message="Loading purchase orders..." />
      ) : orders.state.status === "forbidden" ? (
        <EmptyState icon="lock-closed-outline" title="Access restricted" description={orders.state.message} />
      ) : orders.state.status === "error" ? (
        <ErrorState message={orders.state.message} onRetry={reload} />
      ) : (
        (() => {
          const statuses = FILTERS.find((f) => f.id === filter)?.statuses ?? [];
          const rows = orders.state.data.filter((r) => statuses.includes(r.purchaseOrder.status));
          if (rows.length === 0) {
            return (
              <EmptyState
                icon="cart-outline"
                title="No purchase orders here"
                description="Purchase requests become orders after all three founders approve them."
              />
            );
          }
          return (
            <View style={procurementStyles.list}>
              {rows.map((r) => {
                const po = r.purchaseOrder;
                const receivable = po.status === "approved" || po.status === "partially_received";
                const queuedDelivery = waiting
                  .forOrder(po.id)
                  .some((e) => e.operation.kind === "api.call" && e.operation.tag === "procurement.delivery");
                return (
                  <View key={po.id} style={styles.item}>
                    <OrderRow
                      order={po}
                      supplierName={r.supplierName}
                      waitingNote={queuedDelivery ? "Delivery saved on this phone, not sent yet" : null}
                      onPress={() =>
                        router.push({
                          pathname: "/procurement/order/[purchaseOrderId]",
                          params: { purchaseOrderId: po.id },
                        })
                      }
                    />
                    {isFounder && receivable && !queuedDelivery ? (
                      <Pressable
                        onPress={() =>
                          router.push({
                            pathname: "/procurement/receive/[purchaseOrderId]",
                            params: { purchaseOrderId: po.id },
                          })
                        }
                        accessibilityRole="button"
                        style={styles.receiveLink}
                      >
                        <Ionicons name="cube-outline" size={16} color={colors.brandPrimary} />
                        <Text style={styles.receiveText}>Record delivery</Text>
                      </Pressable>
                    ) : null}
                  </View>
                );
              })}
            </View>
          );
        })()
      )}
    </ScreenContainer>
  );
}

const styles = StyleSheet.create({
  content: { gap: spacing.lg },
  item: { gap: spacing.xs },
  receiveLink: {
    flexDirection: "row",
    alignItems: "center",
    alignSelf: "flex-end",
    gap: spacing.xs,
    paddingHorizontal: spacing.sm,
    paddingVertical: spacing.xs,
  },
  receiveText: { ...typography.label, color: colors.brandPrimary },
});
