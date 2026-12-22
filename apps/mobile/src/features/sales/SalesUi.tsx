import { Pressable, StyleSheet, Text, View } from "react-native";
import { Ionicons } from "@expo/vector-icons";
import { Badge, Card, type BadgeTone } from "@/components/ui";
import {
  PAYMENT_METHODS,
  SYNC_LABELS,
  paymentLabel,
  syncStateOf,
  type HistoryItem,
  type PaymentMethod,
  type SyncState,
} from "@/features/sales/sale-model";
import { formatDateTime, formatMoney } from "@/lib/format";
import { colors, radius, spacing, typography } from "@/theme";

const SYNC_TONE: Record<SyncState, BadgeTone> = {
  synced: "success",
  waiting: "warning",
  needs_attention: "danger",
  not_sent: "danger",
};

export function SyncBadge({ state }: { state: SyncState }) {
  return <Badge label={SYNC_LABELS[state]} tone={SYNC_TONE[state]} />;
}

/** How the customer paid. One tap, large targets. */
export function PaymentPicker({
  value,
  onChange,
}: {
  value: PaymentMethod | null;
  onChange: (method: PaymentMethod) => void;
}) {
  return (
    <View style={styles.paymentList} accessibilityRole="radiogroup">
      {PAYMENT_METHODS.map((m) => {
        const selected = value === m.value;
        return (
          <Pressable
            key={m.value}
            onPress={() => onChange(m.value)}
            accessibilityRole="radio"
            accessibilityState={{ selected }}
            style={[styles.payment, selected && styles.paymentSelected]}
          >
            <Ionicons
              name={selected ? "radio-button-on" : "radio-button-off"}
              size={22}
              color={selected ? colors.brandPrimary : colors.textMuted}
            />
            <View style={styles.flex}>
              <Text style={styles.paymentLabel}>{m.label}</Text>
              <Text style={styles.paymentHint}>{m.hint}</Text>
            </View>
          </Pressable>
        );
      })}
    </View>
  );
}

export function itemSyncState(item: HistoryItem): SyncState {
  return item.kind === "queued" ? syncStateOf(item.queued.status) : "synced";
}

/** One sale in a list: amount, how it was paid, when, and whether it is confirmed. */
export function SaleRow({ item, onPress }: { item: HistoryItem; onPress: () => void }) {
  const cancelled = item.kind === "confirmed" && item.sale.status === "voided";
  const itemCount =
    item.kind === "confirmed"
      ? item.sale.lines.reduce((n, l) => n + l.quantity, 0)
      : item.queued.lines.reduce((n, l) => n + l.quantity, 0);
  return (
    <Pressable onPress={onPress} accessibilityRole="button">
      <Card variant="outlined">
        <View style={styles.rowTop}>
          <View style={styles.flex}>
            <Text style={styles.amount}>{formatMoney(item.totalAmount, "ETB")}</Text>
            <Text style={styles.meta}>
              {itemCount} {itemCount === 1 ? "item" : "items"} · {paymentLabel(item.paymentMethod)}
            </Text>
          </View>
          {cancelled ? <Badge label="Cancelled" tone="neutral" /> : <SyncBadge state={itemSyncState(item)} />}
        </View>
        <Text style={styles.caption}>
          {item.kind === "confirmed" ? `${item.sale.saleRef} · ` : "Saved on this phone · "}
          {formatDateTime(item.soldAt)}
        </Text>
      </Card>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  paymentList: { gap: spacing.sm },
  payment: {
    flexDirection: "row",
    alignItems: "center",
    gap: spacing.md,
    padding: spacing.md,
    minHeight: 56,
    borderRadius: radius.md,
    borderWidth: 1,
    borderColor: colors.border,
    backgroundColor: colors.surface,
  },
  paymentSelected: { borderColor: colors.brandPrimary, backgroundColor: colors.brandPrimarySoft },
  paymentLabel: { ...typography.bodyMedium, color: colors.textPrimary },
  paymentHint: { ...typography.caption, color: colors.textSecondary },
  rowTop: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: spacing.md },
  amount: { ...typography.h3, color: colors.textPrimary },
  meta: { ...typography.body, color: colors.textSecondary },
  caption: { ...typography.caption, color: colors.textMuted, marginTop: spacing.xs },
});
