import { useState } from "react";
import { Alert, StyleSheet, Text, View } from "react-native";
import { Ionicons } from "@expo/vector-icons";
import { BrandHeader, Badge, Button, Card, EmptyState, ScreenContainer, type BadgeTone } from "@/components/ui";
import { useSafeBack } from "@/hooks/use-safe-back";
import { formatDateTime } from "@/lib/format";
import { useConnectivity } from "@/offline/connectivity";
import { outbox, useOutbox, type OutboxEntry, type OutboxStatus } from "@/offline/outbox";
import { syncNow } from "@/offline/SyncEngine";
import { colors, radius, spacing, typography } from "@/theme";

const STATUS: Record<OutboxStatus, { label: string; tone: BadgeTone }> = {
  pending: { label: "Waiting to send", tone: "warning" },
  syncing: { label: "Sending...", tone: "brand" },
  failed: { label: "Not sent", tone: "danger" },
  conflict: { label: "Needs review", tone: "danger" },
};

/**
 * Sync & offline status: what is saved on this phone and what still has to
 * reach AKA LOZI. Nothing listed here has been accepted by the business yet.
 */
export default function SyncScreen() {
  const goBack = useSafeBack("/(tabs)/more");
  const { online, lastContactAt } = useConnectivity();
  const { entries, lastSyncedAt, syncing } = useOutbox();
  const [busy, setBusy] = useState(false);

  const runSync = async () => {
    setBusy(true);
    try {
      await syncNow();
    } finally {
      setBusy(false);
    }
  };

  const confirmDiscard = (entry: OutboxEntry) => {
    const isSale = entry.operation.kind === "api.call" && entry.operation.tag === "sale.record";
    Alert.alert(
      isSale ? "Remove this sale?" : "Discard this change?",
      isSale
        ? "This sale has not been recorded and no stock was taken out. If you remove it, it is lost. Only do this if the sale did not happen."
        : `"${entry.title}" will be removed from this phone and never sent.`,
      [
        { text: "Keep", style: "cancel" },
        { text: "Discard", style: "destructive", onPress: () => outbox.discard(entry.id) },
      ],
    );
  };

  const pending = entries.filter((e) => e.status === "pending" || e.status === "syncing").length;

  return (
    <ScreenContainer>
      <BrandHeader onBack={goBack} />
      <View style={styles.titleBlock}>
        <Text style={styles.title} accessibilityRole="header">
          Sync & Offline
        </Text>
        <Text style={styles.subtitle}>
          Changes made without internet are kept on this phone and sent automatically when
          you&apos;re back online.
        </Text>
      </View>

      <Card>
        <View style={styles.statusRow}>
          <View style={[styles.statusIcon, online ? styles.iconOnline : styles.iconOffline]}>
            <Ionicons
              name={online ? "cloud-done-outline" : "cloud-offline-outline"}
              size={22}
              color={online ? colors.brandPrimary : colors.textSecondary}
            />
          </View>
          <View style={styles.flex}>
            <Text style={styles.statusTitle}>{online ? "Online" : "Offline"}</Text>
            <Text style={styles.muted}>
              {online
                ? "Connected to AKA LOZI."
                : "Showing data saved on this phone. You can keep working."}
            </Text>
          </View>
        </View>
        <View style={styles.divider} />
        <InfoRow
          label="Last synced"
          value={lastSyncedAt ? formatDateTime(new Date(lastSyncedAt).toISOString()) : "Not yet"}
        />
        <InfoRow
          label="Last connected"
          value={lastContactAt ? formatDateTime(new Date(lastContactAt).toISOString()) : "Not this session"}
        />
        <InfoRow label="Waiting to send" value={String(pending)} />
      </Card>

      <Button
        label={syncing || busy ? "Syncing..." : "Sync now"}
        onPress={() => void runSync()}
        loading={syncing || busy}
        disabled={syncing || busy}
      />

      <Text style={styles.sectionTitle}>Changes on this phone</Text>
      {entries.length === 0 ? (
        <EmptyState
          icon="checkmark-done-outline"
          title="Everything is sent"
          description="There are no changes waiting on this phone."
        />
      ) : (
        <View style={styles.list}>
          {entries.map((entry) => (
            <Card key={entry.id} variant="outlined">
              <View style={styles.entryHeader}>
                <View style={styles.flex}>
                  <Text style={styles.entryTitle} numberOfLines={2}>
                    {entry.title}
                  </Text>
                  <Text style={styles.muted} numberOfLines={2}>
                    {entry.subtitle}
                  </Text>
                </View>
                <Badge label={STATUS[entry.status].label} tone={STATUS[entry.status].tone} />
              </View>
              <Text style={styles.caption}>
                Saved {formatDateTime(new Date(entry.createdAt).toISOString())}
                {entry.attempts > 0 ? ` · ${entry.attempts} ${entry.attempts === 1 ? "try" : "tries"}` : ""}
              </Text>
              {entry.message ? (
                <View style={styles.messageBox}>
                  <Text style={styles.messageText}>{entry.message}</Text>
                </View>
              ) : null}
              {entry.status === "failed" || entry.status === "conflict" ? (
                <View style={styles.actions}>
                  <View style={styles.flex}>
                    <Button label="Try again" variant="outline" onPress={() => outbox.retry(entry.id)} />
                  </View>
                  <View style={styles.flex}>
                    <Button label="Discard" variant="outline" onPress={() => confirmDiscard(entry)} />
                  </View>
                </View>
              ) : null}
            </Card>
          ))}
        </View>
      )}
    </ScreenContainer>
  );
}

function InfoRow({ label, value }: { label: string; value: string }) {
  return (
    <View style={styles.infoRow}>
      <Text style={styles.muted}>{label}</Text>
      <Text style={styles.infoValue}>{value}</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  titleBlock: { gap: spacing.xs },
  title: { ...typography.h1, color: colors.textPrimary },
  subtitle: { ...typography.body, color: colors.textSecondary },
  statusRow: { flexDirection: "row", alignItems: "center", gap: spacing.md },
  statusIcon: {
    width: 44,
    height: 44,
    borderRadius: 22,
    alignItems: "center",
    justifyContent: "center",
  },
  iconOnline: { backgroundColor: colors.brandPrimarySoft },
  iconOffline: { backgroundColor: colors.surfaceMuted },
  statusTitle: { ...typography.h3, color: colors.textPrimary },
  muted: { ...typography.caption, color: colors.textSecondary },
  caption: { ...typography.caption, fontSize: 12, color: colors.textMuted },
  divider: {
    height: StyleSheet.hairlineWidth,
    backgroundColor: colors.border,
    marginVertical: spacing.sm,
  },
  infoRow: {
    flexDirection: "row",
    justifyContent: "space-between",
    paddingVertical: 4,
  },
  infoValue: { ...typography.caption, fontWeight: "600", color: colors.textPrimary },
  sectionTitle: { ...typography.h3, color: colors.textPrimary },
  list: { gap: spacing.md },
  entryHeader: { flexDirection: "row", alignItems: "flex-start", gap: spacing.md },
  entryTitle: { ...typography.bodyMedium, color: colors.textPrimary },
  messageBox: {
    marginTop: spacing.sm,
    backgroundColor: colors.dangerSoft,
    borderRadius: radius.sm,
    padding: spacing.sm,
  },
  messageText: { ...typography.caption, color: colors.danger },
  actions: { flexDirection: "row", gap: spacing.sm, marginTop: spacing.sm },
});
