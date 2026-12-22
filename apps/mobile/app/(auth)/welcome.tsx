import { Pressable, StyleSheet, Text, View } from "react-native";
import { useRouter } from "expo-router";
import { BrandLogo } from "@/components/brand/BrandLogo";
import { GrowthIllustration } from "@/components/brand/GrowthIllustration";
import { Button, Notice, ScreenContainer } from "@/components/ui";
import { useAuth } from "@/features/auth/AuthProvider";
import { useApiHealth } from "@/hooks/use-api-health";
import { colors, radius, spacing, typography } from "@/theme";

/** Section 1 · Page 2 — Welcome. */
export default function WelcomeScreen() {
  const router = useRouter();
  const { state } = useAuth();
  const sessionNotice = state.status === "signedOut" ? state.notice : null;

  return (
    <ScreenContainer contentStyle={styles.content}>
      <BrandLogo width={120} />
      <GrowthIllustration />

      <View style={styles.copy}>
        <Text style={styles.title} accessibilityRole="header">
          Grow Your Business Together
        </Text>
        <Text style={styles.subtitle}>
          Manage your business operations with AKA LOZI Business Hub.
        </Text>
      </View>

      {sessionNotice ? <Notice tone="warning" message={sessionNotice} /> : null}

      <View style={styles.actions}>
        <Button
          label="Get Started  →"
          onPress={() => router.push("/(auth)/register")}
          variant="primary"
          style={styles.pill}
        />
        <Button
          label="Login"
          onPress={() => router.push("/(auth)/login")}
          variant="outline"
          style={[styles.pill, styles.outline]}
        />
      </View>

      <ServerStatus />
    </ScreenContainer>
  );
}

/**
 * Compact backend reachability check (kept from the earlier welcome screen so
 * connection problems are visible before signing in).
 */
function ServerStatus() {
  const { state, refresh } = useApiHealth(true);

  const label = (() => {
    switch (state.status) {
      case "idle":
      case "checking":
        return { text: "Checking server connection...", color: colors.textMuted };
      case "reachable":
        return { text: "Server online", color: colors.success };
      case "unconfigured":
        return { text: "Server address not configured", color: colors.warning };
      case "unreachable":
        return { text: "Server unreachable · tap to retry", color: colors.danger };
    }
  })();

  return (
    <Pressable
      onPress={() => void refresh()}
      disabled={state.status === "checking"}
      accessibilityRole="button"
      accessibilityLabel={`${label.text}. Check server connection`}
      style={styles.status}
    >
      <View style={[styles.statusDot, { backgroundColor: label.color }]} />
      <Text style={styles.statusText}>{label.text}</Text>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  content: {
    flexGrow: 1,
    gap: spacing.xl,
    paddingTop: spacing.lg,
  },
  copy: {
    gap: spacing.sm,
    alignItems: "center",
  },
  title: {
    fontSize: 28,
    lineHeight: 34,
    fontWeight: "700",
    color: colors.textPrimary,
    textAlign: "center",
  },
  subtitle: {
    ...typography.body,
    color: colors.textSecondary,
    textAlign: "center",
    maxWidth: 300,
  },
  actions: {
    gap: spacing.md,
    marginTop: "auto",
  },
  pill: {
    borderRadius: radius.xl,
    minHeight: 52,
  },
  outline: {
    borderColor: colors.brandPrimary,
    backgroundColor: "transparent",
  },
  status: {
    minHeight: 44,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: spacing.sm,
  },
  statusDot: {
    width: 8,
    height: 8,
    borderRadius: 4,
  },
  statusText: {
    ...typography.caption,
    color: colors.textSecondary,
  },
});
