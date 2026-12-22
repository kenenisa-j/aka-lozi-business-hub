import { useRef, useState } from "react";
import { Alert, StyleSheet, Text, TextInput, View } from "react-native";
import { useLocalSearchParams, useRouter } from "expo-router";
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
import {
  describeProcurementError,
  procurementPaths,
  sendOrQueue,
  splitNotes,
} from "@/features/procurement/api";
import {
  FounderApprovals,
  InfoRow,
  ScreenHeading,
  SectionHeader,
  procurementStyles,
} from "@/features/procurement/components";
import { useMemberNames, useWaitingProcurement } from "@/features/procurement/hooks";
import { parsePurchaseOrderDetails, parseSupplierDetails } from "@/features/procurement/parsers";
import { PO_STATUS_PRESENTATION, formatQuantity } from "@/features/procurement/presentation";
import { useFocusReload, useProcurementContext } from "@/features/procurement/state";
import { formatDate, formatMoney } from "@/lib/format";
import { colors, radius, spacing, typography } from "@/theme";

type Decision = "approved" | "rejected";
type Done = { decision: Decision; queued: boolean; finalStatus: string | null };

/**
 * Page 31 — Purchase Approval (decision). POST purchase-orders/{id}/approvals.
 * The backend only accepts decisions from the three founders in the order's
 * approval snapshot; a repeat of the same decision is a no-op, so a decision
 * made offline can safely be sent later.
 */
export default function PurchaseDecisionScreen() {
  const router = useRouter();
  const goBack = useSafeBack("/procurement/approvals");
  const { purchaseOrderId } = useLocalSearchParams<{ purchaseOrderId: string }>();
  const { businessId, userId, isFounder, request } = useProcurementContext();
  const [reloadToken, reload] = useFocusReload();
  const nameOf = useMemberNames(businessId, reloadToken);
  const waiting = useWaitingProcurement(businessId);
  const [rejecting, setRejecting] = useState(false);
  const [reason, setReason] = useState("");
  const [reasonError, setReasonError] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const busyRef = useRef(false);
  const [done, setDone] = useState<Done | null>(null);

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
    const approved = done.decision === "approved";
    return (
      <ScreenContainer contentStyle={styles.content}>
        <BrandHeader />
        <ScreenHeading title={done.queued ? "Decision Not Sent Yet" : approved ? "You Approved" : "You Rejected"} />
        {done.queued ? (
          <Notice
            tone="warning"
            title="Saved on this phone"
            message={`You're offline. Your ${approved ? "approval" : "rejection"} will be sent automatically when you're back online. It doesn't count until AKA LOZI receives it.`}
          />
        ) : (
          <Notice
            tone={approved ? "success" : "info"}
            message={
              done.finalStatus === "approved"
                ? "All three founders have approved. This is now a purchase order."
                : done.finalStatus === "rejected"
                  ? "The request is rejected. A rejection by any founder stops it."
                  : "Your decision is recorded. Waiting for the other founders."
            }
          />
        )}
        <Button
          label="Back to Approvals"
          onPress={() => router.replace("/procurement/approvals")}
        />
        <Button
          label="View Details"
          variant="outline"
          onPress={() =>
            router.replace({
              pathname: "/procurement/order/[purchaseOrderId]",
              params: { purchaseOrderId: purchaseOrderId ?? "" },
            })
          }
        />
      </ScreenContainer>
    );
  }

  if (order.state.status === "loading") {
    return (
      <ScreenContainer>
        <BrandHeader onBack={goBack} />
        <LoadingState message="Loading request..." />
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
  const notes = splitNotes(po.notes);
  const mine = approvals.find((a) => a.founderUserId === userId) ?? null;
  const queued = waiting
    .forOrder(po.id)
    .find((e) => e.operation.kind === "api.call" && e.operation.tag === "procurement.decision");
  const canDecide =
    isFounder && po.status === "pending_approval" && mine?.decision === "pending" && !queued;

  const decide = (decision: Decision) => {
    if (decision === "rejected" && !reason.trim()) {
      setReasonError("Write why you're rejecting this request.");
      return;
    }
    setReasonError(null);
    Alert.alert(
      decision === "approved" ? "Approve this purchase?" : "Reject this purchase?",
      decision === "approved"
        ? `${formatMoney(po.totalAmount, po.currency)} for ${po.orderNumber}. It becomes an order once all three founders approve.`
        : "A rejection by any founder stops this purchase request.",
      [
        { text: "Cancel", style: "cancel" },
        {
          text: decision === "approved" ? "Approve" : "Reject",
          style: decision === "rejected" ? "destructive" : "default",
          onPress: () => void send(decision),
        },
      ],
    );
  };

  const send = async (decision: Decision) => {
    if (busyRef.current || !businessId) return;
    busyRef.current = true;
    setBusy(true);
    setError(null);
    try {
      const outcome = await sendOrQueue(
        request,
        {
          businessId,
          method: "POST",
          path: procurementPaths.orderApprovals(businessId, po.id),
          body: { decision, comment: decision === "rejected" ? reason.trim() : null },
          idempotencyKey: null,
          tag: "procurement.decision",
          refId: po.id,
        },
        {
          title: `${decision === "approved" ? "Approve" : "Reject"} purchase ${po.orderNumber}`,
          subtitle: formatMoney(po.totalAmount, po.currency),
        },
      );
      setDone({
        decision,
        queued: outcome.kind === "queued",
        finalStatus:
          outcome.kind === "sent" ? parsePurchaseOrderDetails(outcome.payload).purchaseOrder.status : null,
      });
    } catch (caught) {
      setError(describeProcurementError(caught));
      reload();
    } finally {
      busyRef.current = false;
      setBusy(false);
    }
  };

  const supplierName = supplier.state.status === "ready" ? supplier.state.data.supplier.name : "No supplier yet";

  return (
    <ScreenContainer contentStyle={styles.content}>
      <BrandHeader onBack={busy ? undefined : goBack} />
      <ScreenHeading title="Purchase Approval" subtitle={`${po.orderNumber} · ${notes.title ?? supplierName}`} />

      <View style={styles.amountCard}>
        <Text style={styles.amountLabel}>Requested amount</Text>
        <Text style={styles.amount}>{formatMoney(po.totalAmount, po.currency)}</Text>
        <Badge label={PO_STATUS_PRESENTATION[po.status].label} tone={PO_STATUS_PRESENTATION[po.status].tone} />
      </View>

      <View style={procurementStyles.card}>
        <InfoRow label="Supplier" value={supplierName} />
        <InfoRow label="Requested by" value={nameOf(po.createdByUserId)} />
        <InfoRow label="Required by" value={po.expectedDate ? formatDate(po.expectedDate) : "Not set"} />
        {notes.reason ? <InfoRow label="Reason" value={notes.reason} /> : null}
      </View>

      <SectionHeader title="Request details" />
      <View style={procurementStyles.card}>
        {items.map((item) => (
          <InfoRow
            key={item.id}
            label={`${item.description} (${formatQuantity(item.quantity)} ${item.unit})`}
            value={formatMoney(item.lineTotal, po.currency)}
          />
        ))}
      </View>

      <SectionHeader title="Approval status" />
      <View style={procurementStyles.card}>
        <FounderApprovals approvals={approvals} nameOf={nameOf} userId={userId} />
      </View>

      {queued ? (
        <Notice
          tone="warning"
          title="Your decision is not sent yet"
          message={queued.message ?? "It is saved on this phone and will be sent when you're back online."}
        />
      ) : null}

      {canDecide ? (
        <>
          {rejecting ? (
            <View style={procurementStyles.card}>
              <Text style={styles.reasonLabel}>Reason for rejection</Text>
              <TextInput
                value={reason}
                onChangeText={setReason}
                placeholder="Explain why, so the requester can fix it"
                placeholderTextColor={colors.textMuted}
                multiline
                maxLength={2000}
                style={[styles.reasonInput, reasonError ? styles.inputError : null]}
                accessibilityLabel="Reason for rejection"
              />
              {reasonError ? <Text style={styles.errorText}>{reasonError}</Text> : null}
            </View>
          ) : null}
          {error ? <Notice tone="error" title="Not recorded" message={error} /> : null}
          {rejecting ? (
            <View style={styles.actions}>
              <View style={styles.flex}>
                <Button label="Cancel" variant="ghost" onPress={() => setRejecting(false)} disabled={busy} />
              </View>
              <View style={styles.flex}>
                <Button label="Confirm Reject" onPress={() => decide("rejected")} loading={busy} disabled={busy} />
              </View>
            </View>
          ) : (
            <View style={styles.actions}>
              <View style={styles.flex}>
                <Button label="Reject" variant="outline" onPress={() => setRejecting(true)} disabled={busy} />
              </View>
              <View style={styles.flex}>
                <Button label="Approve" onPress={() => decide("approved")} loading={busy} disabled={busy} />
              </View>
            </View>
          )}
        </>
      ) : !queued ? (
        <Notice
          tone="info"
          message={
            !isFounder
              ? "Only the three founders can approve purchase requests."
              : po.status !== "pending_approval"
                ? "This request is no longer waiting for approval."
                : mine
                  ? `You already ${mine.decision} this request.`
                  : "You're not one of the founders asked to approve this request."
          }
        />
      ) : null}
    </ScreenContainer>
  );
}

const styles = StyleSheet.create({
  content: { gap: spacing.lg },
  flex: { flex: 1 },
  amountCard: {
    alignItems: "center",
    gap: spacing.xs,
    padding: spacing.lg,
    borderRadius: radius.lg,
    backgroundColor: colors.goldSoft,
    borderWidth: 1,
    borderColor: colors.gold,
  },
  amountLabel: { ...typography.label, color: colors.goldStrong },
  amount: { ...typography.display, color: colors.textPrimary },
  reasonLabel: { ...typography.label, color: colors.textSecondary },
  reasonInput: {
    ...typography.body,
    color: colors.textPrimary,
    minHeight: 96,
    textAlignVertical: "top",
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: radius.md,
    padding: spacing.md,
    backgroundColor: colors.background,
  },
  inputError: { borderColor: colors.danger },
  errorText: { ...typography.caption, color: colors.danger },
  actions: { flexDirection: "row", gap: spacing.md },
});
