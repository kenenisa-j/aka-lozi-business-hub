import { StyleSheet, Text, View } from "react-native";
import { Ionicons } from "@expo/vector-icons";
import { colors, radius, spacing, typography } from "@/theme";

export type NoticeTone = "info" | "success" | "warning" | "error";

interface NoticeProps {
  message: string;
  tone?: NoticeTone;
  title?: string;
}

const toneStyles: Record<
  NoticeTone,
  { bg: string; fg: string; icon: keyof typeof Ionicons.glyphMap }
> = {
  info: { bg: colors.infoSoft, fg: colors.info, icon: "information-circle-outline" },
  success: { bg: colors.successSoft, fg: colors.success, icon: "checkmark-circle-outline" },
  warning: { bg: colors.warningSoft, fg: colors.warning, icon: "alert-circle-outline" },
  error: { bg: colors.dangerSoft, fg: colors.danger, icon: "close-circle-outline" },
};

/** Inline status message for forms and screens (announced to screen readers). */
export function Notice({ message, tone = "info", title }: NoticeProps) {
  const palette = toneStyles[tone];
  return (
    <View
      style={[styles.box, { backgroundColor: palette.bg }]}
      accessibilityRole={tone === "error" ? "alert" : "text"}
      accessibilityLiveRegion="polite"
    >
      <Ionicons name={palette.icon} size={18} color={palette.fg} />
      <View style={styles.textGroup}>
        {title ? <Text style={[styles.title, { color: palette.fg }]}>{title}</Text> : null}
        <Text style={[styles.message, { color: palette.fg }]}>{message}</Text>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  box: {
    flexDirection: "row",
    alignItems: "flex-start",
    gap: spacing.sm,
    borderRadius: radius.md,
    padding: spacing.md,
  },
  textGroup: {
    flex: 1,
    gap: 2,
  },
  title: {
    ...typography.label,
  },
  message: {
    ...typography.caption,
  },
});
