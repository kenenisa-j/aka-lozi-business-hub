import { ActivityIndicator, StyleSheet, Text, View } from "react-native";
import { colors, spacing, typography } from "@/theme";

interface LoadingStateProps {
  message?: string;
  /** Use "onBrand" on the dark brand background (e.g. the launch screen). */
  tone?: "default" | "onBrand";
  /** Compact variant for loading inside a card section. */
  compact?: boolean;
}

export function LoadingState({
  message = "Loading...",
  tone = "default",
  compact = false,
}: LoadingStateProps) {
  const onBrand = tone === "onBrand";
  return (
    <View
      style={[styles.container, compact && styles.compact]}
      accessibilityRole="progressbar"
      accessibilityLabel={message}
    >
      <ActivityIndicator
        size={compact ? "small" : "large"}
        color={onBrand ? colors.textOnBrand : colors.brandPrimary}
      />
      <Text style={[styles.message, onBrand && styles.messageOnBrand]}>
        {message}
      </Text>
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    paddingVertical: spacing.xxl,
    paddingHorizontal: spacing.lg,
    alignItems: "center",
    justifyContent: "center",
    gap: spacing.md,
  },
  compact: {
    paddingVertical: spacing.md,
    flexDirection: "row",
    justifyContent: "flex-start",
    paddingHorizontal: 0,
  },
  message: {
    ...typography.body,
    color: colors.textSecondary,
    textAlign: "center",
  },
  messageOnBrand: {
    color: colors.brandPrimarySoft,
  },
});
