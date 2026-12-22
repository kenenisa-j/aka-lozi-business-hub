import type { ReactNode } from "react";
import { Pressable, StyleSheet, Text, View } from "react-native";
import { Ionicons } from "@expo/vector-icons";
import { Card, LoadingState } from "@/components/ui";
import type { ResourceState } from "@/features/dashboard/use-business-resource";
import { colors, radius, spacing, typography } from "@/theme";

interface DashboardSectionProps<T> {
  title: string;
  icon: keyof typeof Ionicons.glyphMap;
  state: ResourceState<T>;
  onRetry: () => void;
  /** Optional navigation to the related module screen. */
  onOpen?: () => void;
  openLabel?: string;
  /** Short note shown under the title (e.g. data-source caveats). */
  caption?: string;
  children: (data: T) => ReactNode;
}

/** A dashboard card that renders loading / error / forbidden / ready states uniformly. */
export function DashboardSection<T>({
  title,
  icon,
  state,
  onRetry,
  onOpen,
  openLabel = "Open",
  caption,
  children,
}: DashboardSectionProps<T>) {
  return (
    <Card>
      <View style={styles.header}>
        <View style={styles.iconBox}>
          <Ionicons name={icon} size={18} color={colors.brandPrimary} />
        </View>
        <View style={styles.titleGroup}>
          <Text style={styles.title} accessibilityRole="header">
            {title}
          </Text>
          {caption ? <Text style={styles.caption}>{caption}</Text> : null}
        </View>
        {onOpen ? (
          <Pressable
            onPress={onOpen}
            accessibilityRole="button"
            accessibilityLabel={`${openLabel} ${title}`}
            hitSlop={8}
            style={({ pressed }) => [styles.openButton, pressed && styles.pressed]}
          >
            <Text style={styles.openText}>{openLabel}</Text>
            <Ionicons name="chevron-forward" size={16} color={colors.brandPrimary} />
          </Pressable>
        ) : null}
      </View>

      {state.status === "loading" ? (
        <LoadingState compact message="Loading..." />
      ) : state.status === "forbidden" ? (
        <View style={styles.statusRow}>
          <Ionicons name="lock-closed-outline" size={16} color={colors.textMuted} />
          <Text style={styles.mutedText}>{state.message}</Text>
        </View>
      ) : state.status === "error" ? (
        <View style={styles.errorBlock}>
          <View style={styles.statusRow}>
            <Ionicons name="alert-circle-outline" size={16} color={colors.danger} />
            <Text style={styles.errorText}>{state.message}</Text>
          </View>
          <Pressable
            onPress={onRetry}
            accessibilityRole="button"
            accessibilityLabel={`Retry loading ${title}`}
            style={({ pressed }) => [styles.retryButton, pressed && styles.pressed]}
          >
            <Text style={styles.openText}>Retry</Text>
          </Pressable>
        </View>
      ) : (
        children(state.data)
      )}
    </Card>
  );
}

/** One label/value line inside a section. */
export function StatRow({
  label,
  value,
  emphasize = false,
}: {
  label: string;
  value: string;
  emphasize?: boolean;
}) {
  return (
    <View style={styles.statRow}>
      <Text style={styles.statLabel}>{label}</Text>
      <Text style={[styles.statValue, emphasize && styles.statValueStrong]}>{value}</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  header: {
    flexDirection: "row",
    alignItems: "center",
    gap: spacing.md,
  },
  iconBox: {
    width: 36,
    height: 36,
    borderRadius: radius.md,
    backgroundColor: colors.brandPrimarySoft,
    alignItems: "center",
    justifyContent: "center",
  },
  titleGroup: {
    flex: 1,
    gap: 2,
  },
  title: {
    ...typography.h3,
    color: colors.textPrimary,
  },
  caption: {
    ...typography.caption,
    color: colors.textMuted,
  },
  openButton: {
    minHeight: 48,
    minWidth: 48,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "flex-end",
    gap: 2,
  },
  openText: {
    ...typography.label,
    color: colors.brandPrimary,
  },
  pressed: {
    opacity: 0.7,
  },
  statusRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: spacing.sm,
  },
  errorBlock: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: spacing.sm,
  },
  mutedText: {
    ...typography.caption,
    color: colors.textMuted,
    flex: 1,
  },
  errorText: {
    ...typography.caption,
    color: colors.danger,
    flex: 1,
  },
  retryButton: {
    minHeight: 48,
    minWidth: 48,
    paddingHorizontal: spacing.md,
    alignItems: "center",
    justifyContent: "center",
    borderRadius: radius.md,
    borderWidth: 1,
    borderColor: colors.borderStrong,
  },
  statRow: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "baseline",
    gap: spacing.md,
  },
  statLabel: {
    ...typography.body,
    color: colors.textSecondary,
    flex: 1,
  },
  statValue: {
    ...typography.bodyMedium,
    color: colors.textPrimary,
    textAlign: "right",
  },
  statValueStrong: {
    fontWeight: "700",
  },
});
