import type { ReactNode } from "react";
import { Pressable, ScrollView, StyleSheet, Text, View } from "react-native";
import { Ionicons } from "@expo/vector-icons";
import { Badge } from "@/components/ui";
import type {
  PurchaseOrder,
  PurchaseOrderApproval,
} from "@/features/procurement/model";
import { PO_STATUS_PRESENTATION } from "@/features/procurement/presentation";
import { splitNotes } from "@/features/procurement/api";
import { formatDate, formatDateTime, formatMoney } from "@/lib/format";
import { colors, radius, shadows, spacing, typography } from "@/theme";

type IconName = keyof typeof Ionicons.glyphMap;

export function ScreenHeading({ title, subtitle }: { title: string; subtitle?: string }) {
  return (
    <View style={styles.heading}>
      <Text style={styles.title} accessibilityRole="header">
        {title}
      </Text>
      {subtitle ? <Text style={styles.subtitle}>{subtitle}</Text> : null}
    </View>
  );
}

export function SectionHeader({
  title,
  actionLabel,
  onAction,
}: {
  title: string;
  actionLabel?: string;
  onAction?: () => void;
}) {
  return (
    <View style={styles.sectionHeader}>
      <Text style={styles.sectionTitle}>{title}</Text>
      {actionLabel && onAction ? (
        <Pressable onPress={onAction} accessibilityRole="button" hitSlop={8}>
          <Text style={styles.sectionAction}>{actionLabel}</Text>
        </Pressable>
      ) : null}
    </View>
  );
}

export function StatCard({
  icon,
  label,
  value,
  tone = "brand",
  onPress,
}: {
  icon: IconName;
  label: string;
  value: string;
  tone?: "brand" | "gold" | "accent" | "success";
  onPress?: () => void;
}) {
  const palette = {
    brand: { bg: colors.brandPrimarySoft, fg: colors.brandPrimary },
    gold: { bg: colors.goldSoft, fg: colors.goldStrong },
    accent: { bg: colors.accentSoft, fg: colors.accent },
    success: { bg: colors.successSoft, fg: colors.success },
  }[tone];
  return (
    <Pressable
      onPress={onPress}
      disabled={!onPress}
      accessibilityRole={onPress ? "button" : "summary"}
      accessibilityLabel={`${label}: ${value}`}
      style={({ pressed }) => [styles.stat, pressed && styles.pressed]}
    >
      <View style={[styles.statIcon, { backgroundColor: palette.bg }]}>
        <Ionicons name={icon} size={18} color={palette.fg} />
      </View>
      <Text style={styles.statValue}>{value}</Text>
      <Text style={styles.statLabel} numberOfLines={2}>
        {label}
      </Text>
    </Pressable>
  );
}

export function QuickAction({
  icon,
  label,
  onPress,
}: {
  icon: IconName;
  label: string;
  onPress: () => void;
}) {
  return (
    <Pressable
      onPress={onPress}
      accessibilityRole="button"
      style={({ pressed }) => [styles.quick, pressed && styles.pressed]}
    >
      <View style={styles.quickIcon}>
        <Ionicons name={icon} size={20} color={colors.brandPrimary} />
      </View>
      <Text style={styles.quickLabel} numberOfLines={2}>
        {label}
      </Text>
    </Pressable>
  );
}

/** One purchase request / order in a list. */
export function OrderRow({
  order,
  supplierName,
  onPress,
  waitingNote,
  asRequest = false,
}: {
  order: PurchaseOrder;
  supplierName: string;
  onPress: () => void;
  waitingNote?: string | null;
  asRequest?: boolean;
}) {
  const status = PO_STATUS_PRESENTATION[order.status];
  const { title } = splitNotes(order.notes);
  return (
    <Pressable
      onPress={onPress}
      accessibilityRole="button"
      style={({ pressed }) => [styles.row, pressed && styles.pressed]}
    >
      <View style={styles.rowIcon}>
        <Ionicons
          name={asRequest ? "document-text-outline" : "cart-outline"}
          size={20}
          color={colors.brandPrimary}
        />
      </View>
      <View style={styles.rowBody}>
        <Text style={styles.rowTitle} numberOfLines={1}>
          {title ?? supplierName}
        </Text>
        <Text style={styles.rowMeta} numberOfLines={1}>
          {order.orderNumber} · {supplierName}
        </Text>
        <Text style={styles.rowMeta}>
          {formatDate(order.orderDate)}
          {order.expectedDate ? ` · Needed by ${formatDate(order.expectedDate)}` : ""}
        </Text>
        {waitingNote ? <Text style={styles.waitingNote}>{waitingNote}</Text> : null}
      </View>
      <View style={styles.rowRight}>
        <Text style={styles.rowAmount}>{formatMoney(order.totalAmount, order.currency)}</Text>
        <Badge label={asRequest ? status.requestLabel : status.label} tone={status.tone} />
      </View>
    </Pressable>
  );
}

/** The three founders' decisions on a purchase order. */
export function FounderApprovals({
  approvals,
  nameOf,
  userId,
}: {
  approvals: readonly PurchaseOrderApproval[];
  nameOf: (id: string) => string;
  userId: string | null;
}) {
  const approved = approvals.filter((a) => a.decision === "approved").length;
  return (
    <View style={styles.approvals}>
      <Text style={styles.approvalSummary}>
        {approved} of {approvals.length || 3} founders approved
      </Text>
      {approvals.map((a) => (
        <View key={a.id} style={styles.approvalRow}>
          <Ionicons
            name={
              a.decision === "approved"
                ? "checkmark-circle"
                : a.decision === "rejected"
                  ? "close-circle"
                  : "time-outline"
            }
            size={20}
            color={
              a.decision === "approved"
                ? colors.success
                : a.decision === "rejected"
                  ? colors.danger
                  : colors.textMuted
            }
          />
          <View style={styles.approvalBody}>
            <Text style={styles.approvalName}>
              {nameOf(a.founderUserId)}
              {a.founderUserId === userId ? " (you)" : ""}
            </Text>
            <Text style={styles.approvalMeta}>
              {a.decision === "pending"
                ? "Waiting for decision"
                : `${a.decision === "approved" ? "Approved" : "Rejected"}${
                    a.decidedAt ? ` · ${formatDateTime(a.decidedAt)}` : ""
                  }`}
            </Text>
            {a.comment ? <Text style={styles.approvalComment}>“{a.comment}”</Text> : null}
          </View>
        </View>
      ))}
    </View>
  );
}

export function Chips<T extends string>({
  options,
  value,
  onChange,
}: {
  options: readonly { id: T; label: string }[];
  value: T;
  onChange: (id: T) => void;
}) {
  return (
    <ScrollView
      horizontal
      showsHorizontalScrollIndicator={false}
      contentContainerStyle={styles.chips}
      accessibilityRole="tablist"
    >
      {options.map((o) => {
        const selected = o.id === value;
        return (
          <Pressable
            key={o.id}
            onPress={() => onChange(o.id)}
            accessibilityRole="tab"
            accessibilityState={{ selected }}
            style={[styles.chip, selected && styles.chipSelected]}
          >
            <Text style={[styles.chipText, selected && styles.chipTextSelected]}>{o.label}</Text>
          </Pressable>
        );
      })}
    </ScrollView>
  );
}

export function InfoRow({ label, value }: { label: string; value: ReactNode }) {
  return (
    <View style={styles.infoRow}>
      <Text style={styles.infoLabel}>{label}</Text>
      {typeof value === "string" ? <Text style={styles.infoValue}>{value}</Text> : value}
    </View>
  );
}

export const procurementStyles = StyleSheet.create({
  card: {
    backgroundColor: colors.surface,
    borderRadius: radius.lg,
    borderWidth: 1,
    borderColor: colors.border,
    padding: spacing.md,
    gap: spacing.sm,
    ...shadows.sm,
  },
  list: {
    gap: spacing.md,
  },
  muted: {
    ...typography.caption,
    color: colors.textSecondary,
  },
});

const styles = StyleSheet.create({
  pressed: { opacity: 0.78 },
  heading: { gap: 2 },
  title: { ...typography.h1, color: colors.textPrimary },
  subtitle: { ...typography.caption, color: colors.textSecondary },
  sectionHeader: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
  },
  sectionTitle: { ...typography.h3, color: colors.textPrimary },
  sectionAction: { ...typography.label, color: colors.accent },
  stat: {
    flexBasis: "47%",
    flexGrow: 1,
    backgroundColor: colors.surface,
    borderRadius: radius.lg,
    borderWidth: 1,
    borderColor: colors.border,
    padding: spacing.md,
    gap: spacing.xs,
    ...shadows.sm,
  },
  statIcon: {
    width: 34,
    height: 34,
    borderRadius: radius.md,
    alignItems: "center",
    justifyContent: "center",
  },
  statValue: { ...typography.h2, color: colors.textPrimary },
  statLabel: { ...typography.caption, color: colors.textSecondary },
  quick: {
    flex: 1,
    alignItems: "center",
    gap: spacing.xs,
    paddingVertical: spacing.sm,
  },
  quickIcon: {
    width: 48,
    height: 48,
    borderRadius: 24,
    backgroundColor: colors.brandPrimarySoft,
    borderWidth: 1,
    borderColor: colors.brandBorder,
    alignItems: "center",
    justifyContent: "center",
  },
  quickLabel: { ...typography.caption, color: colors.textPrimary, textAlign: "center" },
  row: {
    backgroundColor: colors.surface,
    borderRadius: radius.lg,
    borderWidth: 1,
    borderColor: colors.border,
    padding: spacing.md,
    flexDirection: "row",
    gap: spacing.md,
    ...shadows.sm,
  },
  rowIcon: {
    width: 40,
    height: 40,
    borderRadius: radius.md,
    backgroundColor: colors.brandPrimarySoft,
    alignItems: "center",
    justifyContent: "center",
  },
  rowBody: { flex: 1, gap: 2 },
  rowTitle: { ...typography.bodyMedium, fontWeight: "600", color: colors.textPrimary },
  rowMeta: { ...typography.caption, color: colors.textSecondary },
  rowRight: { alignItems: "flex-end", gap: spacing.xs },
  rowAmount: { ...typography.bodyMedium, fontWeight: "700", color: colors.textPrimary },
  waitingNote: { ...typography.caption, color: colors.goldStrong },
  approvals: { gap: spacing.sm },
  approvalSummary: { ...typography.label, color: colors.textSecondary },
  approvalRow: { flexDirection: "row", gap: spacing.sm, alignItems: "flex-start" },
  approvalBody: { flex: 1, gap: 2 },
  approvalName: { ...typography.bodyMedium, color: colors.textPrimary },
  approvalMeta: { ...typography.caption, color: colors.textSecondary },
  approvalComment: { ...typography.caption, color: colors.textPrimary, fontStyle: "italic" },
  chips: { gap: spacing.sm, paddingVertical: 2 },
  chip: {
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.xs + 2,
    borderRadius: 999,
    borderWidth: 1,
    borderColor: colors.border,
    backgroundColor: colors.surface,
  },
  chipSelected: { backgroundColor: colors.brandPrimary, borderColor: colors.brandPrimary },
  chipText: { ...typography.label, color: colors.textSecondary },
  chipTextSelected: { color: colors.textOnBrand },
  infoRow: {
    flexDirection: "row",
    justifyContent: "space-between",
    gap: spacing.md,
    paddingVertical: spacing.xs,
  },
  infoLabel: { ...typography.caption, color: colors.textSecondary },
  infoValue: {
    ...typography.bodyMedium,
    color: colors.textPrimary,
    flexShrink: 1,
    textAlign: "right",
  },
});
