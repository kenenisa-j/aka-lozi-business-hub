import { StyleSheet, View } from "react-native";
import { useRouter } from "expo-router";
import {
  BrandHeader,
  EmptyState,
  ErrorState,
  LoadingState,
  Notice,
  ScreenContainer,
} from "@/components/ui";
import { useSafeBack } from "@/hooks/use-safe-back";
import { OrderRow, ScreenHeading, procurementStyles } from "@/features/procurement/components";
import { usePurchaseOrders, useWaitingProcurement } from "@/features/procurement/hooks";
import { useFocusReload, useProcurementContext } from "@/features/procurement/state";
import { spacing } from "@/theme";

/** Page 31 (list) — purchase requests waiting for founder approval. */
export default function PurchaseApprovalsScreen() {
  const router = useRouter();
  const goBack = useSafeBack("/procurement");
  const { businessId, isFounder } = useProcurementContext();
  const [reloadToken, reload] = useFocusReload();
  const orders = usePurchaseOrders(businessId, reloadToken);
  const waiting = useWaitingProcurement(businessId);

  return (
    <ScreenContainer contentStyle={styles.content}>
      <BrandHeader onBack={goBack} />
      <ScreenHeading
        title="Purchase Approval"
        subtitle="Every purchase needs all three founders. One rejection stops it."
      />
      {!isFounder ? (
        <Notice
          tone="info"
          message="Only founders approve purchase requests. You can follow their progress here."
        />
      ) : null}

      {orders.state.status === "loading" ? (
        <LoadingState message="Loading requests..." />
      ) : orders.state.status === "forbidden" ? (
        <EmptyState icon="lock-closed-outline" title="Access restricted" description={orders.state.message} />
      ) : orders.state.status === "error" ? (
        <ErrorState message={orders.state.message} onRetry={reload} />
      ) : (
        (() => {
          const pending = orders.state.data.filter(
            (r) => r.purchaseOrder.status === "pending_approval",
          );
          if (pending.length === 0) {
            return (
              <EmptyState
                icon="shield-checkmark-outline"
                title="Nothing waiting for approval"
                description="New purchase requests will appear here."
              />
            );
          }
          return (
            <View style={procurementStyles.list}>
              {pending.map((r) => (
                <OrderRow
                  key={r.purchaseOrder.id}
                  order={r.purchaseOrder}
                  supplierName={r.supplierName}
                  asRequest
                  waitingNote={
                    waiting.forOrder(r.purchaseOrder.id).length > 0
                      ? "Your decision is saved on this phone, not sent yet"
                      : null
                  }
                  onPress={() =>
                    router.push({
                      pathname: isFounder
                        ? "/procurement/approve/[purchaseOrderId]"
                        : "/procurement/order/[purchaseOrderId]",
                      params: { purchaseOrderId: r.purchaseOrder.id },
                    })
                  }
                />
              ))}
            </View>
          );
        })()
      )}
    </ScreenContainer>
  );
}

const styles = StyleSheet.create({
  content: { gap: spacing.lg },
});
