import { Pressable, StyleSheet, Text, View } from "react-native";
import { useRouter } from "expo-router";
import { Ionicons } from "@expo/vector-icons";
import { useConnectivity } from "@/offline/connectivity";
import { useOutbox } from "@/offline/outbox";
import { colors, radius, spacing, typography } from "@/theme";

/**
 * One-line status shown at the top of screens when something about the
 * connection or unsent changes needs the user's attention. Hidden when
 * everything is online and sent. Tapping opens the Sync screen.
 */
export function SyncStatusBar() {
  const router = useRouter();
  const { online } = useConnectivity();
  const { userId, entries, syncing } = useOutbox();

  const pending = entries.filter((e) => e.status === "pending" || e.status === "syncing").length;
  const problems = entries.filter((e) => e.status === "failed" || e.status === "conflict").length;

  let tone: "offline" | "busy" | "problem" | null = null;
  let icon: keyof typeof Ionicons.glyphMap = "cloud-offline-outline";
  let text = "";

  if (problems > 0) {
    tone = "problem";
    icon = "alert-circle-outline";
    text = `${problems} ${problems === 1 ? "change needs" : "changes need"} your attention`;
  } else if (!online) {
    tone = "offline";
    icon = "cloud-offline-outline";
    text =
      pending > 0
        ? `Offline · ${pending} ${pending === 1 ? "change" : "changes"} waiting to send`
        : "Offline · showing data saved on this phone";
  } else if (pending > 0) {
    tone = "busy";
    icon = "sync-outline";
    text = syncing
      ? `Sending ${pending} ${pending === 1 ? "change" : "changes"}...`
      : `${pending} ${pending === 1 ? "change" : "changes"} waiting to send`;
  }

  if (!tone) return null;

  const palette = PALETTE[tone];
  return (
    <Pressable
      onPress={userId ? () => router.push("/sync") : undefined}
      disabled={!userId}
      accessibilityRole={userId ? "button" : "text"}
      accessibilityLabel={userId ? `${text}. Open sync status` : text}
      accessibilityLiveRegion="polite"
      style={({ pressed }) => [
        styles.bar,
        { backgroundColor: palette.bg, borderColor: palette.border },
        pressed && styles.pressed,
      ]}
    >
      <Ionicons name={icon} size={16} color={palette.fg} />
      <Text style={[styles.text, { color: palette.fg }]} numberOfLines={1}>
        {text}
      </Text>
      {userId ? (
        <View style={styles.chevron}>
          <Ionicons name="chevron-forward" size={14} color={palette.fg} />
        </View>
      ) : null}
    </Pressable>
  );
}

const PALETTE = {
  offline: { bg: colors.surfaceMuted, border: colors.border, fg: colors.textSecondary },
  busy: { bg: colors.brandPrimarySoft, border: colors.brandBorder, fg: colors.brandPrimary },
  problem: { bg: colors.dangerSoft, border: colors.dangerSoft, fg: colors.danger },
} as const;

const styles = StyleSheet.create({
  bar: {
    flexDirection: "row",
    alignItems: "center",
    gap: spacing.xs,
    marginHorizontal: spacing.lg,
    marginTop: spacing.xs,
    paddingHorizontal: spacing.md,
    paddingVertical: 6,
    borderRadius: radius.pill,
    borderWidth: 1,
  },
  text: {
    ...typography.caption,
    fontWeight: "600",
    flex: 1,
  },
  chevron: {
    marginLeft: "auto",
  },
  pressed: {
    opacity: 0.8,
  },
});
