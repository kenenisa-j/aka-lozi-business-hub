import { StyleSheet, Text, View } from "react-native";
import { colors, radius, spacing, typography } from "@/theme";

export type BadgeTone =
  | "neutral"
  | "brand"
  | "accent"
  | "success"
  | "warning"
  | "danger";

interface BadgeProps {
  label: string;
  tone?: BadgeTone;
}

const toneMap: Record<BadgeTone, { bg: string; text: string }> = {
  neutral: { bg: colors.surfaceMuted, text: colors.textSecondary },
  brand: { bg: colors.brandPrimarySoft, text: colors.brandPrimary },
  accent: { bg: colors.accentSoft, text: colors.accent },
  success: { bg: colors.successSoft, text: colors.success },
  warning: { bg: colors.warningSoft, text: colors.warning },
  danger: { bg: colors.dangerSoft, text: colors.danger },
};

export function Badge({ label, tone = "neutral" }: BadgeProps) {
  const palette = toneMap[tone];

  return (
    <View style={[styles.badge, { backgroundColor: palette.bg }]}>
      <Text style={[styles.label, { color: palette.text }]}>{label}</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  badge: {
    alignSelf: "flex-start",
    paddingHorizontal: spacing.sm,
    paddingVertical: 4,
    borderRadius: radius.pill,
  },
  label: {
    ...typography.caption,
    fontWeight: "600",
  },
});
