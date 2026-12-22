import { useRef, useState } from "react";
import { Pressable, StyleSheet, Text, View, type TextInputInstance } from "react-native";
import { useLocalSearchParams, useRouter } from "expo-router";
import { BrandLogo } from "@/components/brand/BrandLogo";
import { Button, Notice, ScreenContainer, TextField } from "@/components/ui";
import { useAuth } from "@/features/auth/AuthProvider";
import {
  describeAuthError,
  hasErrors,
  serverFieldErrors,
  validateLoginForm,
  type FieldErrors,
  type LoginForm,
} from "@/features/auth/validation";
import { colors, radius, spacing, typography } from "@/theme";

const LOGIN_FIELDS = ["email", "password"] as const;

/** Section 1 · Page 3 — Login. */
export default function LoginScreen() {
  const router = useRouter();
  // Pre-filled when arriving from the email verification screen.
  const params = useLocalSearchParams<{ email?: string }>();
  const { state, signIn } = useAuth();
  const [form, setForm] = useState<LoginForm>({
    email: typeof params.email === "string" ? params.email : "",
    password: "",
  });
  const [errors, setErrors] = useState<FieldErrors<keyof LoginForm>>({});
  const [formError, setFormError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const passwordRef = useRef<TextInputInstance>(null);

  const sessionNotice = state.status === "signedOut" ? state.notice : null;

  const update = (field: keyof LoginForm) => (value: string) => {
    setForm((prev) => ({ ...prev, [field]: value }));
    if (errors[field]) {
      setErrors((prev) => ({ ...prev, [field]: undefined }));
    }
  };

  const handleSubmit = async () => {
    if (submitting) return;
    const clientErrors = validateLoginForm(form);
    setErrors(clientErrors);
    setFormError(null);
    if (hasErrors(clientErrors)) return;

    setSubmitting(true);
    try {
      // On success the session state changes and the root navigator routes
      // to the workspace picker or dashboard; this screen unmounts.
      await signIn(form.email, form.password);
    } catch (error) {
      setErrors(serverFieldErrors(error, LOGIN_FIELDS));
      setFormError(describeAuthError(error, "login"));
      // Never keep the password around after a failed attempt.
      setForm((prev) => ({ ...prev, password: "" }));
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <ScreenContainer keyboardAware contentStyle={styles.content}>
      <BrandLogo width={150} />

      <View style={styles.heading}>
        <Text style={styles.title} accessibilityRole="header">
          Welcome Back
        </Text>
        <Text style={styles.subtitle}>Sign in to your account</Text>
      </View>

      {sessionNotice ? <Notice tone="warning" message={sessionNotice} /> : null}

      <View style={styles.form}>
        <TextField
          icon="mail-outline"
          placeholder="Email Address"
          value={form.email}
          onChangeText={update("email")}
          keyboardType="email-address"
          autoCapitalize="none"
          autoCorrect={false}
          autoComplete="email"
          textContentType="emailAddress"
          returnKeyType="next"
          submitBehavior="submit"
          onSubmitEditing={() => passwordRef.current?.focus()}
          editable={!submitting}
          errorText={errors.email}
        />

        <TextField
          ref={passwordRef}
          icon="lock-closed-outline"
          placeholder="Password"
          password
          value={form.password}
          onChangeText={update("password")}
          autoCapitalize="none"
          autoCorrect={false}
          autoComplete="current-password"
          textContentType="password"
          returnKeyType="go"
          onSubmitEditing={() => void handleSubmit()}
          editable={!submitting}
          errorText={errors.password}
        />

        {formError ? <Notice tone="error" message={formError} /> : null}

        <Button
          label={submitting ? "Signing In..." : "Login"}
          onPress={() => void handleSubmit()}
          loading={submitting}
          variant="primary"
          style={styles.primary}
        />
      </View>

      <Pressable
        onPress={() => router.replace("/(auth)/register")}
        disabled={submitting}
        accessibilityRole="link"
        style={styles.switchLink}
      >
        <Text style={styles.switchText}>
          Don&apos;t have an account? <Text style={styles.switchAction}>Sign Up</Text>
        </Text>
      </Pressable>
    </ScreenContainer>
  );
}

const styles = StyleSheet.create({
  content: {
    flexGrow: 1,
    gap: spacing.xl,
    paddingTop: spacing.xl,
  },
  heading: {
    gap: spacing.xs,
  },
  title: {
    ...typography.display,
    color: colors.textPrimary,
  },
  subtitle: {
    ...typography.body,
    color: colors.textSecondary,
  },
  form: {
    gap: spacing.md,
  },
  primary: {
    marginTop: spacing.sm,
    minHeight: 52,
    borderRadius: radius.md,
  },
  switchLink: {
    minHeight: 48,
    alignItems: "center",
    justifyContent: "center",
    paddingVertical: spacing.sm,
    marginTop: "auto",
  },
  switchText: {
    ...typography.body,
    color: colors.textSecondary,
  },
  switchAction: {
    color: colors.brandPrimary,
    fontWeight: "700",
  },
});
