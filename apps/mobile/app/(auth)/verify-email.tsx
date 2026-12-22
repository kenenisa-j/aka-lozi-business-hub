import { StyleSheet, Text, View } from "react-native";
import { useLocalSearchParams, useRouter } from "expo-router";
import { InboxIllustration } from "@/components/brand/InboxIllustration";
import { Button, Notice, ScreenContainer } from "@/components/ui";
import { colors, radius, spacing, typography } from "@/theme";

/**
 * Section 1 · Page 5 — Email Verification.
 *
 * Reached only when /api/auth/register succeeds without issuing a session
 * (`requiresEmailConfirmation: true`). There is no session yet, so the app
 * cannot detect confirmation itself: after clicking the link the user signs in,
 * and login succeeds only once the address is confirmed.
 *
 * Resend is shown but disabled: the backend exposes no resend-verification
 * endpoint (only login, register, refresh, logout and me).
 */
export default function VerifyEmailScreen() {
  const router = useRouter();
  const params = useLocalSearchParams<{ email?: string }>();
  const email = typeof params.email === "string" && params.email ? params.email : null;

  const backToLogin = () =>
    router.replace(
      email ? { pathname: "/(auth)/login", params: { email } } : "/(auth)/login",
    );

  return (
    <ScreenContainer contentStyle={styles.content}>
      <View style={styles.hero}>
        <InboxIllustration />
        <Text style={styles.title} accessibilityRole="header">
          Check Your Inbox
        </Text>
        <Text style={styles.body}>
          We&apos;ve sent a verification link to{" "}
          {email ? <Text style={styles.email}>{email}</Text> : "your email address"}.
          Please check your inbox and click the link to verify your account.
        </Text>
        <Text style={styles.hint}>
          After verifying, come back and log in. Can&apos;t find it? Check your spam
          or junk folder.
        </Text>
      </View>

      <View style={styles.actions}>
        <Button
          label="Resend Email"
          onPress={() => {}}
          disabled
          variant="primary"
          style={styles.button}
        />
        <Notice
          tone="info"
          message="Resending the verification email isn't available in the app yet. If the link expired, contact your AKA LOZI administrator."
        />
        <Button
          label="Back to Login"
          onPress={backToLogin}
          variant="outline"
          style={[styles.button, styles.outline]}
        />
      </View>
    </ScreenContainer>
  );
}

const styles = StyleSheet.create({
  content: {
    flexGrow: 1,
    gap: spacing.xl,
    paddingTop: spacing.xxl,
  },
  hero: {
    alignItems: "center",
    gap: spacing.md,
  },
  title: {
    ...typography.display,
    color: colors.textPrimary,
    textAlign: "center",
    marginTop: spacing.md,
  },
  body: {
    ...typography.body,
    color: colors.textSecondary,
    textAlign: "center",
  },
  email: {
    color: colors.textPrimary,
    fontWeight: "700",
  },
  hint: {
    ...typography.caption,
    color: colors.textMuted,
    textAlign: "center",
  },
  actions: {
    gap: spacing.md,
    marginTop: "auto",
  },
  button: {
    minHeight: 52,
    borderRadius: radius.md,
  },
  outline: {
    borderColor: colors.brandPrimary,
    backgroundColor: "transparent",
  },
});
