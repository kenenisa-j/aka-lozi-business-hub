import { StyleSheet, Text, View } from "react-native";
import { useLocalSearchParams, useRouter } from "expo-router";
import { Ionicons } from "@expo/vector-icons";
import {
  Badge,
  BrandHeader,
  Button,
  EmptyState,
  ErrorState,
  LoadingState,
  Notice,
  ScreenContainer,
} from "@/components/ui";
import { useSafeBack } from "@/hooks/use-safe-back";
import { useBusinessResource } from "@/features/dashboard/use-business-resource";
import { procurementPaths, splitNotes } from "@/features/procurement/api";
import {
  FounderApprovals,
  InfoRow,
  ScreenHeading,
  SectionHeader,
  procurementStyles,
} from "@/features/procurement/components";
import { useMemberNames, useWaitingProcurement } from "@/features/procurement/hooks";
import {
  parsePurchaseOrderDetails,
  parseSupplierDetails,
  parseSupplierHistory,
} from "@/features/procurement/parsers";
import {
  PO_STATUS_PRESENTATION,
  formatQuantity,
} from "@/features/procurement/presentation";
import { categoryName } from "@/features/procurement/categories";
import { useFocusReload, useProcurementContext } from "@/features/procurement/state";
import { formatDate, formatDateTime, formatMoney } from "@/lib/format";
import { colors, radius, spacing, typography } from "@/theme";

/** Page 30 — Purchase Details (GET purchase-orders/{id}). */
export default function PurchaseDetailsScreen() {
  const router = useRouter();
  const goBack = useSafeBack("/procurement");
  const { purchaseOrderId } = useLocalSearchParams<{ purchaseOrderId: string }>();
  const { businessId, userId, isFounder } = useProcurementContext();
  const [reloadToken, reload] = useFocusReload();
  const nameOf = useMemberNames(businessId, reloadToken);
  const waiting = useWaitingProcurement(businessId);

  const order = useBusinessResource(
    businessId && purchaseOrderId ? procurementPaths.order(businessId, purchaseOrderId) : null,
    parsePurchaseOrderDetails,
    reloadToken,
  );
  const supplierId = order.state.status === "ready" ? order.state.data.purchaseOrder.supplierId : null;
  const supplier = useBusinessResource(
    businessId && supplierId ? procurementPaths.supplier(businessId, supplierId) : null,
    parseSupplierDetails,
    reloadToken,
  );
  const history = useBusinessResource(
    businessId && supplierId ? procurementPaths.supplierHistory(businessId, supplierId) : null,
    parseSupplierHistory,
    reloadToken,
  );

  if (order.state.status === "loading") {
    return (
      <ScreenContainer>
        <BrandHeader onBack={goBack} />
        <LoadingState message="Loading purchase request..." />
      </ScreenContainer>
    );
  }
  if (order.state.status !== "ready") {
    return (
      <ScreenContainer>
        <BrandHeader onBack={goBack} />
        {order.state.status === "forbidden" ? (
          <EmptyState icon="lock-closed-outline" title="Access restricted" description={order.state.message} />
        ) : (
          <ErrorState message={order.state.message} onRetry={reload} />
        )}
      </ScreenContainer>
    );
  }

  const { purchaseOrder: po, items, approvals } = order.state.data;
  const status = PO_STATUS_PRESENTATION[po.status];
  const notes = splitNotes(po.notes);
  const mine = approvals.find((a) => a.founderUserId === userId) ?? null;
  const queued = waiting.forOrder(po.id);
  const queuedDecision = queued.find(
    (e) => e.operation.kind === "api.call" && e.operation.tag === "procurement.decision",
  );
  const queuedDelivery = queued.find(
    (e) => e.operation.kind === "api.call" && e.operation.tag === "procurement.delivery",
  );
  const canDecide =
    isFounder && po.status === "pending_approval" && mine?.decision === "pending" && !queuedDecision;
  const canReceive =
    isFounder && (po.status === "approved" || po.status === "partially_received");
  const deliveries =
    history.state.status === "ready"
      ? history.state.data.goodsReceipts.filter((r) => r.purchaseOrderId === po.id)
      : [];
  const supplierInfo = supplier.state.status === "ready" ? supplier.state.data : null;
  const primaryContact =
    supplierInfo?.contacts.find((c) => c.isPrimary) ?? supplierInfo?.contacts[0] ?? null;

  return (
    <ScreenContainer contentStyle={styles.content}>
      <BrandHeader onBack={goBack} />
      <ScreenHeading
        title={notes.title ?? "Purchase Details"}
        subtitle={`${po.status === "pending_approval" ? "Purchase request" : "Purchase order"} · ${po.orderNumber}`}
      />

      <View style={styles.hero}>
        <Text style={styles.heroLabel}>
          {po.status === "pending_approval" ? "Estimated total" : "Order total"}
        </Text>
        <Text style={styles.heroAmount}>{formatMoney(po.totalAmount, po.currency)}</Text>
        <Badge label={status.label} tone={status.tone} />
      </View>

      {queuedDecision || queuedDelivery ? (
        <Notice
          tone="warning"
          title="Saved on this phone, not sent yet"
          message={
            queuedDecision
              ? "Your decision will be sent when you're back online. It doesn't count until AKA LOZI receives it."
              : "Your delivery record will be sent when you're back online. Stock and accounts are not updated until then."
          }
        />
      ) : null}

      <View style={procurementStyles.card}>
        <InfoRow label="Reference" value={po.orderNumber} />
        <InfoRow label="Requested by" value={nameOf(po.createdByUserId)} />
        <InfoRow label="Submitted" value={po.createdAt ? formatDateTime(po.createdAt) : formatDate(po.orderDate)} />
        <InfoRow label="Order date" value={formatDate(po.orderDate)} />
        <InfoRow label="Required by" value={po.expectedDate ? formatDate(po.expectedDate) : "Not set"} />
        {po.approvedAt ? <InfoRow label="Approved" value={formatDateTime(po.approvedAt)} /> : null}
      </View>

      <SectionHeader title="Supplier" />
      <View style={procurementStyles.card}>
        <View style={styles.supplierRow}>
          <Ionicons name="storefront-outline" size={20} color={colors.brandPrimary} />
          <Text style={styles.supplierName}>{supplierId ? (supplierInfo?.supplier.name ?? "Loading supplier...") : "No supplier yet"}</Text>
        </View>
        {supplierInfo ? (
          <Text style={procurementStyles.muted}>
            {[
              primaryContact?.fullName,
              primaryContact?.phone ?? supplierInfo.supplier.phone,
              primaryContact?.email ?? supplierInfo.supplier.email,
            ]
              .filter(Boolean)
              .join(" · ") || "No contact details saved"}
          </Text>
        ) : null}
      </View>

      <SectionHeader title={`Items (${items.length})`} />
      <View style={procurementStyles.card}>
        {items.map((item, index) => (
          <View key={item.id} style={[styles.item, index > 0 && styles.itemDivider]}>
            <View style={styles.flex}>
              <Text style={styles.itemName}>{item.description}</Text>
              <Text style={procurementStyles.muted}>
                {categoryName(item.category)} · {formatQuantity(item.quantity)} {item.unit} ×{" "}
                {formatMoney(item.unitPrice, po.currency)}
              </Text>
            </View>
            <Text style={styles.itemTotal}>{formatMoney(item.lineTotal, po.currency)}</Text>
          </View>
        ))}
        <View style={[styles.item, styles.itemDivider]}>
          <Text style={styles.totalLabel}>Total</Text>
          <Text style={styles.itemTotal}>{formatMoney(po.totalAmount, po.currency)}</Text>
        </View>
      </View>

      {notes.reason || notes.notes || (!notes.title && po.notes) ? (
        <>
          <SectionHeader title="Notes" />
          <View style={procurementStyles.card}>
            {notes.reason ? <InfoBlock label="Reason" value={notes.reason} /> : null}
            {notes.notes ? <InfoBlock label="Additional notes" value={notes.notes} /> : null}
            {!notes.title && po.notes ? <InfoBlock label="Notes" value={po.notes} /> : null}
          </View>
        </>
      ) : null}

      <SectionHeader title="Founder approval" />
      <View style={procurementStyles.card}>
        <FounderApprovals approvals={approvals} nameOf={nameOf} userId={userId} />
      </View>

      {po.status !== "pending_approval" && po.status !== "rejected" ? (
        <>
          <SectionHeader title="Deliveries" />
          <View style={procurementStyles.card}>
            {deliveries.length === 0 ? (
              <Text style={procurementStyles.muted}>
                {history.state.status === "ready"
                  ? "No delivery recorded yet."
                  : "Delivery records couldn't be loaded."}
              </Text>
            ) : (
              deliveries.map((d) => (
                <View key={d.id} style={styles.deliveryRow}>
                  <Ionicons name="cube-outline" size={18} color={colors.success} />
                  <Text style={styles.flex}>
                    Goods received {formatDate(d.receiptDate)}
                    {d.receivedByUserId ? ` · ${nameOf(d.receivedByUserId)}` : ""}
                  </Text>
                </View>
              ))
            )}
          </View>
        </>
      ) : null}

      {canDecide ? (
        <Button
          label="Review & Decide"
          onPress={() =>
            router.push({
              pathname: "/procurement/approve/[purchaseOrderId]",
              params: { purchaseOrderId: po.id },
            })
          }
        />
      ) : null}
      {canReceive ? (
        <Button
          label="Record Delivery"
          variant={canDecide ? "outline" : "primary"}
          onPress={() =>
            router.push({
              pathname: "/procurement/receive/[purchaseOrderId]",
              params: { purchaseOrderId: po.id },
            })
          }
        />
      ) : null}
      {!isFounder && (po.status === "pending_approval" || po.status === "approved") ? (
        <Text style={[procurementStyles.muted, styles.center]}>
          {po.status === "pending_approval"
            ? "Only the three founders can approve purchase requests."
            : "A founder records the delivery when the goods arrive."}
        </Text>
      ) : null}
    </ScreenContainer>
  );
}

function InfoBlock({ label, value }: { label: string; value: string }) {
  return (
    <View style={styles.block}>
      <Text style={procurementStyles.muted}>{label}</Text>
      <Text style={styles.blockValue}>{value}</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  content: { gap: spacing.lg },
  flex: { flex: 1 },
  center: { textAlign: "center" },
  hero: {
    alignItems: "center",
    gap: spacing.xs,
    padding: spacing.lg,
    borderRadius: radius.lg,
    backgroundColor: colors.brandPrimary,
  },
  heroLabel: { ...typography.label, color: colors.textOnBrandSoft },
  heroAmount: { ...typography.display, color: colors.textOnBrand },
  supplierRow: { flexDirection: "row", alignItems: "center", gap: spacing.sm },
  supplierName: { ...typography.bodyMedium, fontWeight: "600", color: colors.textPrimary },
  item: { flexDirection: "row", gap: spacing.md, paddingVertical: spacing.xs },
  itemDivider: { borderTopWidth: 1, borderTopColor: colors.border, paddingTop: spacing.sm },
  itemName: { ...typography.bodyMedium, color: colors.textPrimary },
  itemTotal: { ...typography.bodyMedium, fontWeight: "700", color: colors.textPrimary },
  totalLabel: { ...typography.label, color: colors.textSecondary, flex: 1 },
  block: { gap: 2 },
  blockValue: { ...typography.body, color: colors.textPrimary },
  deliveryRow: { flexDirection: "row", alignItems: "center", gap: spacing.sm },
});
