import { StyleSheet, Text, View } from "react-native";
import { Badge, Card, type BadgeTone } from "@/components/ui";
import { SYNC_LABELS, syncStateOf, type HistoryItem } from "@/features/production/model";
import { colors, radius, spacing, typography } from "@/theme";

const STEPS = ["Details", "Materials", "Output", "Losses", "Confirm"] as const;

/** "Step 2 of 5" with a thin progress bar, shown on the batch-preparation screens. */
export function StepHeader({ step }: { step: 1 | 2 | 3 | 4 | 5 }) {
  return (
    <View style={styles.steps} accessibilityLabel={`Step ${step} of 5: ${STEPS[step - 1]}`}>
      <Text style={styles.stepText}>
        Step {step} of 5 · {STEPS[step - 1]}
      </Text>
      <View style={styles.bar}>
        <View style={[styles.fill, { width: `${(step / 5) * 100}%` }]} />
      </View>
    </View>
  );
}

const TONES: Record<string, BadgeTone> = {
  completed: "success",
  draft: "neutral",
  reversed: "neutral",
  waiting: "warning",
  needs_attention: "danger",
  not_sent: "danger",
};

export function StatusBadge({ item }: { item: HistoryItem }) {
  const key = item.kind === "queued" ? syncStateOf(item.queued.status) : item.batch.status;
  return <Badge label={SYNC_LABELS[key]} tone={TONES[key] ?? "neutral"} />;
}

export function Stat({ label, value, unit }: { label: string; value: string; unit?: string }) {
  return (
    <Card style={styles.stat}>
      <Text style={styles.statValue}>
        {value}
        {unit ? <Text style={styles.statUnit}> {unit}</Text> : null}
      </Text>
      <Text style={styles.statLabel}>{label}</Text>
    </Card>
  );
}

export function Row({ label, value, strong }: { label: string; value: string; strong?: boolean }) {
  return (
    <View style={styles.row}>
      <Text style={styles.rowLabel}>{label}</Text>
      <Text style={[styles.rowValue, strong && styles.strong]}>{value}</Text>
    </View>
  );
}

export const prodStyles = StyleSheet.create({
  content: { gap: spacing.md },
  title: { ...typography.h1, color: colors.textPrimary },
  subtitle: { ...typography.body, color: colors.textSecondary },
  section: { ...typography.h3, color: colors.textPrimary, marginTop: spacing.sm },
  muted: { ...typography.body, color: colors.textSecondary },
  caption: { ...typography.caption, color: colors.textMuted },
  name: { ...typography.bodyMedium, color: colors.textPrimary },
  problem: { ...typography.caption, color: colors.danger },
  list: { gap: spacing.md },
  flex: { flex: 1 },
  rowBetween: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: spacing.md },
});

const styles = StyleSheet.create({
  steps: { gap: spacing.xs },
  stepText: { ...typography.caption, color: colors.textSecondary },
  bar: { height: 4, borderRadius: radius.pill, backgroundColor: colors.border, overflow: "hidden" },
  fill: { height: 4, backgroundColor: colors.brandPrimary },
  stat: { flex: 1, minWidth: 140 },
  statValue: { ...typography.h2, color: colors.brandPrimary },
  statUnit: { ...typography.body, color: colors.textSecondary },
  statLabel: { ...typography.caption, color: colors.textSecondary },
  row: { flexDirection: "row", justifyContent: "space-between", gap: spacing.md, paddingVertical: 2 },
  rowLabel: { ...typography.body, color: colors.textSecondary, flexShrink: 1 },
  rowValue: { ...typography.bodyMedium, color: colors.textPrimary, textAlign: "right", flexShrink: 1 },
  strong: { color: colors.brandPrimary },
});
