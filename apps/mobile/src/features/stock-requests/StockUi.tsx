import { Pressable, StyleSheet, Text, View } from "react-native";
import { useRouter } from "expo-router";
import { Badge, Card, type BadgeTone } from "@/components/ui";
import {
  STATUS_LABELS,
  SYNC_LABELS,
  summarizeItems,
  syncStateOf,
  waitingLabel,
  type MineItem,
  type RequestListItem,
} from "@/features/stock-requests/model";
import { formatDate } from "@/lib/format";
import { colors, radius, spacing, typography } from "@/theme";

const TONES: Record<string, BadgeTone> = {
  draft: "neutral",
  pending: "warning",
  approved: "success",
  partially_approved: "warning",
  awaiting_fulfillment: "warning",
  partially_fulfilled: "warning",
  fulfilled: "success",
  rejected: "danger",
  cancelled: "neutral",
  waiting: "warning",
  needs_attention: "danger",
  not_sent: "danger",
};

export function StageBadge({ stage }: { stage: string }) {
  return <Badge label={STATUS_LABELS[stage] ?? stage} tone={TONES[stage] ?? "neutral"} />;
}

export function MineBadge({ item }: { item: MineItem }) {
  if (item.kind === "draft") return <Badge label="Draft on this phone" tone="neutral" />;
  if (item.kind === "queued") {
    const s = syncStateOf(item.queued.status);
    return <Badge label={SYNC_LABELS[s]} tone={TONES[s] ?? "warning"} />;
  }
  return <StageBadge stage={item.request.stage} />;
}

export function Stat({ label, value, onPress }: { label: string; value: string; onPress?: () => void }) {
  const body = (
    <Card style={styles.stat}>
      <Text style={styles.statValue}>{value}</Text>
      <Text style={styles.statLabel}>{label}</Text>
    </Card>
  );
  return onPress ? (
    <Pressable onPress={onPress} accessibilityRole="button" style={styles.statWrap}>
      {body}
    </Pressable>
  ) : (
    <View style={styles.statWrap}>{body}</View>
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

/** One request in a list: number, who, date, items, status, and how long it has waited. */
export function RequestCard({ request, showRequester, onPress }: { request: RequestListItem; showRequester?: boolean; onPress: () => void }) {
  return (
    <Pressable onPress={onPress} accessibilityRole="button">
      <Card variant="outlined">
        <View style={s.rowBetween}>
          <View style={s.flex}>
            <Text style={s.name}>
              {request.requestRef}
              {request.priority === "urgent" ? "  ·  Urgent" : ""}
            </Text>
            {showRequester ? <Text style={s.muted}>{request.requesterName}</Text> : null}
            <Text style={s.muted}>{summarizeItems(request.items)}</Text>
            <Text style={s.caption}>
              {formatDate(request.requestDate)} · {request.itemCount} {request.itemCount === 1 ? "item" : "items"}
              {request.status === "pending" && request.submittedAt ? ` · waiting ${waitingLabel(request.submittedAt)}` : ""}
            </Text>
            {request.awaitingConfirmation > 0 ? <Text style={s.alert}>Waiting for you to confirm you received supplies</Text> : null}
          </View>
          <StageBadge stage={request.stage} />
        </View>
      </Card>
    </Pressable>
  );
}

export function useOpenRequest() {
  const router = useRouter();
  return (id: string) => router.push(`/stock-requests/${id}`);
}

export const s = StyleSheet.create({
  content: { gap: spacing.md },
  title: { ...typography.h1, color: colors.textPrimary },
  section: { ...typography.h3, color: colors.textPrimary, marginTop: spacing.sm },
  muted: { ...typography.body, color: colors.textSecondary },
  caption: { ...typography.caption, color: colors.textMuted },
  name: { ...typography.bodyMedium, color: colors.textPrimary },
  alert: { ...typography.caption, color: colors.warning ?? colors.danger },
  problem: { ...typography.caption, color: colors.danger },
  list: { gap: spacing.md },
  flex: { flex: 1 },
  rowBetween: { flexDirection: "row", alignItems: "flex-start", justifyContent: "space-between", gap: spacing.md },
  chips: { flexDirection: "row", flexWrap: "wrap", gap: spacing.sm },
  chip: { paddingHorizontal: spacing.md, paddingVertical: spacing.sm, borderRadius: radius.pill, borderWidth: 1, borderColor: colors.border, backgroundColor: colors.surface },
  chipOn: { borderColor: colors.brandPrimary, backgroundColor: colors.brandPrimarySoft },
  chipText: { ...typography.label, color: colors.textSecondary },
  chipTextOn: { color: colors.brandPrimary },
  stats: { flexDirection: "row", flexWrap: "wrap", gap: spacing.md },
});

const styles = StyleSheet.create({
  statWrap: { flexGrow: 1, flexBasis: 140 },
  stat: { flex: 1 },
  statValue: { ...typography.h2, color: colors.brandPrimary },
  statLabel: { ...typography.caption, color: colors.textSecondary },
  row: { flexDirection: "row", justifyContent: "space-between", gap: spacing.md, paddingVertical: 2 },
  rowLabel: { ...typography.body, color: colors.textSecondary, flexShrink: 1 },
  rowValue: { ...typography.bodyMedium, color: colors.textPrimary, textAlign: "right", flexShrink: 1 },
  strong: { color: colors.brandPrimary },
});
