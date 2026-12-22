import { useRef, useState } from "react";
import { Alert, StyleSheet, Text, TextInput, View } from "react-native";
import { useLocalSearchParams, useRouter } from "expo-router";
import {
  BrandHeader,
  Button,
  EmptyState,
  ErrorState,
  Input,
  LoadingState,
  Notice,
  ScreenContainer,
  DateField,
} from "@/components/ui";
import { useSafeBack } from "@/hooks/use-safe-back";
import { useBusinessResource } from "@/features/dashboard/use-business-resource";
import {
  QUANTITY_PATTERN,
  compareQuantity,
  describeProcurementError,
  isPositiveQuantity,
  newIdempotencyKey,
  procurementPaths,
  sendOrQueue,
} from "@/features/procurement/api";
import { InfoRow, ScreenHeading, SectionHeader, procurementStyles } from "@/features/procurement/components";
import { useWaitingProcurement } from "@/features/procurement/hooks";
import { parsePurchaseOrderDetails, parseSupplierDetails } from "@/features/procurement/parsers";
import { formatQuantity } from "@/features/procurement/presentation";
import { useFocusReload, useProcurementContext } from "@/features/procurement/state";
import { todayIsoDate } from "@/features/expenses/validation";
import { formatDate } from "@/lib/format";
import { colors, radius, spacing, typography } from "@/theme";

const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;

/**
 * Page 33 — Delivery Confirmation. POST purchase-orders/{id}/receipts with
 * only the quantities that actually arrived. Partial deliveries are allowed;
 * the backend refuses more than is still outstanding and itself creates the
 * stock movements and accounting entry. Nothing is assumed received.
 */
export default function DeliveryConfirmationScreen() {
  const router = useRouter();
  const goBack = useSafeBack("/procurement/orders");
  const { purchaseOrderId } = useLocalSearchParams<{ purchaseOrderId: string }>();
  const { businessId, isFounder, request } = useProcurementContext();
  const [reloadToken, reload] = useFocusReload();
  const waiting = useWaitingProcurement(businessId);
  const [received, setReceived] = useState<Record<string, string>>({});
  const [deliveryDate, setDeliveryDate] = useState(todayIsoDate());
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const busyRef = useRef(false);
  const [done, setDone] = useState<{ queued: boolean; status: string | null } | null>(null);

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

  if (done) {
    return (
      <ScreenContainer contentStyle={styles.content}>
        <BrandHeader />
        <ScreenHeading title={done.queued ? "Delivery Not Sent Yet" : "Delivery Recorded"} />
        {done.queued ? (
          <Notice
            tone="warning"
            title="Saved on this phone"
            message="You're offline. The delivery will be sent automatically when you're back online. Stock and accounts are updated only after AKA LOZI receives it."
          />
        ) : (
          <Notice
            tone="success"
            message={
              done.status === "received"
                ? "AKA LOZI recorded the goods. The order is now fully delivered."
                : "AKA LOZI recorded the goods. The rest of the order is still outstanding."
            }
          />
        )}
        <Button
          label="View Order"
          onPress={() =>
            router.replace({
              pathname: "/procurement/order/[purchaseOrderId]",
              params: { purchaseOrderId: purchaseOrderId ?? "" },
            })
          }
        />
        <Button label="Back to Purchase Orders" variant="outline" onPress={() => router.replace("/procurement/orders")} />
      </ScreenContainer>
    );
  }

  if (order.state.status === "loading") {
    return (
      <ScreenContainer>
        <BrandHeader onBack={goBack} />
        <LoadingState message="Loading order..." />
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

  const { purchaseOrder: po, items } = order.state.data;
  const receivable = po.status === "approved" || po.status === "partially_received";
  const nothingReceivedYet = po.status === "approved";
  const queued = waiting
    .forOrder(po.id)
    .some((e) => e.operation.kind === "api.call" && e.operation.tag === "procurement.delivery");

  if (!isFounder || !receivable || queued) {
    return (
      <ScreenContainer contentStyle={styles.content}>
        <BrandHeader onBack={goBack} />
        <ScreenHeading title="Delivery Confirmation" subtitle={po.orderNumber} />
        <Notice
          tone="info"
          message={
            queued
              ? "A delivery for this order is saved on this phone and not sent yet. Wait until it's sent before recording another."
              : !isFounder
                ? "Only founders record deliveries."
                : po.status === "received"
                  ? "This order is already fully delivered."
                  : "Only approved orders can receive goods."
          }
        />
      </ScreenContainer>
    );
  }

  const submit = () => {
    const found: Record<string, string> = {};
    const today = todayIsoDate();
    if (!ISO_DATE.test(deliveryDate.trim())) found.date = "Use the format YYYY-MM-DD.";
    else if (deliveryDate.trim() > today) found.date = "The delivery date can't be in the future.";
    else if (deliveryDate.trim() < po.orderDate) found.date = "The delivery can't be before the order date.";
    const lines: { purchaseOrderItemId: string; quantityReceived: string }[] = [];
    for (const item of items) {
      const value = (received[item.id] ?? "").trim();
      if (!value || /^0+(\.0+)?$/.test(value)) continue;
      if (!QUANTITY_PATTERN.test(value) || !isPositiveQuantity(value)) {
        found[item.id] = "Enter a number (up to 3 decimals).";
      } else if (compareQuantity(value, item.quantity) > 0) {
        found[item.id] = `More than the ${formatQuantity(item.quantity)} ${item.unit} ordered.`;
      } else {
        lines.push({ purchaseOrderItemId: item.id, quantityReceived: value });
      }
    }
    if (lines.length === 0 && Object.keys(found).length === 0) {
      found.lines = "Enter the quantity that actually arrived for at least one item.";
    }
    setErrors(found);
    setError(null);
    if (Object.keys(found).length > 0) return;
    Alert.alert(
      "Confirm delivery?",
      `${lines.length} item${lines.length === 1 ? "" : "s"} received on ${formatDate(deliveryDate.trim())}. This updates stock and the accounts and can't be undone from the app.`,
      [
        { text: "Check again", style: "cancel" },
        { text: "Confirm", onPress: () => void send(lines) },
      ],
    );
  };

  const send = async (lines: { purchaseOrderItemId: string; quantityReceived: string }[]) => {
    if (busyRef.current || !businessId) return;
    busyRef.current = true;
    setBusy(true);
    try {
      const outcome = await sendOrQueue(
        request,
        {
          businessId,
          method: "POST",
          path: procurementPaths.orderReceipts(businessId, po.id),
          body: { receiptDate: deliveryDate.trim(), items: lines },
          idempotencyKey: newIdempotencyKey(),
          tag: "procurement.delivery",
          refId: po.id,
        },
        { title: `Delivery for ${po.orderNumber}`, subtitle: `${lines.length} item(s) received` },
      );
      if (outcome.kind === "sent") {
        // The receipt response has no order status; read the order again.
        let status: string | null = null;
        try {
          status = parsePurchaseOrderDetails(
            await request(procurementPaths.order(businessId, po.id)),
          ).purchaseOrder.status;
        } catch {
          status = null;
        }
        setDone({ queued: false, status });
      } else {
        setDone({ queued: true, status: null });
      }
    } catch (caught) {
      setError(describeProcurementError(caught));
    } finally {
      busyRef.current = false;
      setBusy(false);
    }
  };

  const supplierName = supplier.state.status === "ready" ? supplier.state.data.supplier.name : "No supplier yet";

  return (
    <ScreenContainer contentStyle={styles.content}>
      <BrandHeader onBack={busy ? undefined : goBack} />
      <ScreenHeading
        title="Delivery Confirmation"
        subtitle="Record only what actually arrived. Partial deliveries are fine."
      />

      <View style={procurementStyles.card}>
        <InfoRow label="Purchase order" value={po.orderNumber} />
        <InfoRow label="Supplier" value={supplierName} />
        <InfoRow label="Expected" value={po.expectedDate ? formatDate(po.expectedDate) : "Not set"} />
      </View>

      {!nothingReceivedYet ? (
        <Notice
          tone="info"
          message="Part of this order was already delivered. AKA LOZI refuses more than what is still outstanding for each item."
        />
      ) : null}

      <SectionHeader title="Received quantities" />
      {items.map((item) => (
        <View key={item.id} style={[procurementStyles.card, errors[item.id] ? styles.cardError : null]}>
          <Text style={styles.itemName}>{item.description}</Text>
          <View style={styles.qtyRow}>
            <Qty label="Ordered" value={`${formatQuantity(item.quantity)} ${item.unit}`} />
            <Qty
              label="Still due"
              value={nothingReceivedYet ? `${formatQuantity(item.quantity)} ${item.unit}` : "See order"}
            />
          </View>
          <Text style={styles.fieldLabel}>Received now ({item.unit})</Text>
          <TextInput
            value={received[item.id] ?? ""}
            onChangeText={(v) => setReceived((prev) => ({ ...prev, [item.id]: v.replace(/[\s,]/g, "") }))}
            placeholder="0"
            placeholderTextColor={colors.textMuted}
            keyboardType="decimal-pad"
            style={styles.input}
            accessibilityLabel={`Quantity received for ${item.description}`}
            maxLength={20}
          />
          {errors[item.id] ? <Text style={styles.errorText}>{errors[item.id]}</Text> : null}
        </View>
      ))}
      {errors.lines ? <Text style={styles.errorText}>{errors.lines}</Text> : null}

      <View style={procurementStyles.card}>
        <DateField label="Delivery date" value={deliveryDate} onChange={setDeliveryDate} maximumDate={new Date()} errorText={errors.date} />
        <Text style={procurementStyles.muted}>
          Delivery notes can&apos;t be saved in AKA LOZI yet. Keep the supplier&apos;s delivery note
          with the order papers.
        </Text>
      </View>

      {error ? <Notice tone="error" title="Not recorded" message={error} /> : null}
      <Button label="Confirm Delivery" onPress={submit} loading={busy} disabled={busy} />
    </ScreenContainer>
  );
}

function Qty({ label, value }: { label: string; value: string }) {
  return (
    <View style={styles.qty}>
      <Text style={procurementStyles.muted}>{label}</Text>
      <Text style={styles.qtyValue}>{value}</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  content: { gap: spacing.lg },
  cardError: { borderColor: colors.danger },
  itemName: { ...typography.bodyMedium, fontWeight: "600", color: colors.textPrimary },
  qtyRow: { flexDirection: "row", gap: spacing.md },
  qty: {
    flex: 1,
    padding: spacing.sm,
    borderRadius: radius.md,
    backgroundColor: colors.surfaceMuted,
    gap: 2,
  },
  qtyValue: { ...typography.bodyMedium, color: colors.textPrimary },
  fieldLabel: { ...typography.label, color: colors.textSecondary },
  input: {
    ...typography.body,
    color: colors.textPrimary,
    borderWidth: 1,
    borderColor: colors.brandBorder,
    borderRadius: radius.md,
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.sm,
    backgroundColor: colors.background,
  },
  errorText: { ...typography.caption, color: colors.danger },
});
