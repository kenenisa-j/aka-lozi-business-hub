import { useRef, useState } from "react";
import { Pressable, StyleSheet, Text, View, type TextInputInstance } from "react-native";
import { useRouter } from "expo-router";
import { Ionicons } from "@expo/vector-icons";
import { BrandLogo } from "@/components/brand/BrandLogo";
import { Button, Notice, ScreenContainer, TextField } from "@/components/ui";
import { useAuth } from "@/features/auth/AuthProvider";
import {
  PASSWORD_MIN_LENGTH,
  describeAuthError,
  hasErrors,
  serverFieldErrors,
  validateRegisterForm,
  type FieldErrors,
  type RegisterForm,
} from "@/features/auth/validation";
import { colors, radius, spacing, typography } from "@/theme";

const REGISTER_FIELDS = ["fullName", "email", "password"] as const;

// Phone is optional in the backend register API and is not part of the
// Section 1 design, so it is left empty (and omitted from the request).
const EMPTY_FORM: RegisterForm = {
  fullName: "",
  email: "",
  phone: "",
  password: "",
  confirmPassword: "",
};

/** Section 1 · Page 4 — Create Account. */
export default function RegisterScreen() {
  const router = useRouter();
  const { register } = useAuth();
  const [form, setForm] = useState<RegisterForm>(EMPTY_FORM);
  const [errors, setErrors] = useState<FieldErrors<keyof RegisterForm>>({});
  const [formError, setFormError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const emailRef = useRef<TextInputInstance>(null);
  const passwordRef = useRef<TextInputInstance>(null);
  const confirmRef = useRef<TextInputInstance>(null);

  const update = (field: keyof RegisterForm) => (value: string) => {
    setForm((prev) => ({ ...prev, [field]: value }));
    if (errors[field]) {
      setErrors((prev) => ({ ...prev, [field]: undefined }));
    }
  };

  const goBack = () => {
    if (router.canGoBack()) router.back();
    else router.replace("/(auth)/welcome");
  };

  const handleSubmit = async () => {
    if (submitting) return;
    const clientErrors = validateRegisterForm(form);
    setErrors(clientErrors);
    setFormError(null);
    if (hasErrors(clientErrors)) return;

    setSubmitting(true);
    try {
      const result = await register({
        fullName: form.fullName,
        email: form.email,
        phone: form.phone,
        password: form.password,
      });
      if (result.requiresEmailConfirmation) {
        // No session was issued: the account must be confirmed by email first.
        router.replace({
          pathname: "/(auth)/verify-email",
          params: { email: form.email.trim() },
        });
        return;
      }
      // Otherwise a session was issued and the root navigator leaves this screen.
    } catch (error) {
      setErrors(serverFieldErrors(error, REGISTER_FIELDS));
      setFormError(describeAuthError(error, "register"));
      setForm((prev) => ({ ...prev, password: "", confirmPassword: "" }));
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <ScreenContainer keyboardAware contentStyle={styles.content}>
      <Pressable
        onPress={goBack}
        disabled={submitting}
        accessibilityRole="button"
        accessibilityLabel="Go back"
        hitSlop={8}
        style={styles.back}
      >
        <Ionicons name="arrow-back" size={24} color={colors.textPrimary} />
      </Pressable>

      <BrandLogo width={130} />

      <View style={styles.heading}>
        <Text style={styles.title} accessibilityRole="header">
          Create Account
        </Text>
        <Text style={styles.subtitle}>Join AKA LOZI Business Hub</Text>
      </View>

      <View style={styles.form}>
        <TextField
          icon="person-outline"
          placeholder="Full Name"
          value={form.fullName}
          onChangeText={update("fullName")}
          autoCapitalize="words"
          autoComplete="name"
          textContentType="name"
          returnKeyType="next"
          submitBehavior="submit"
          onSubmitEditing={() => emailRef.current?.focus()}
          editable={!submitting}
          errorText={errors.fullName}
        />

        <TextField
          ref={emailRef}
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
          autoComplete="new-password"
          textContentType="newPassword"
          returnKeyType="next"
          submitBehavior="submit"
          onSubmitEditing={() => confirmRef.current?.focus()}
          editable={!submitting}
          errorText={errors.password}
          helperText={`At least ${PASSWORD_MIN_LENGTH} characters.`}
        />

        <TextField
          ref={confirmRef}
          icon="lock-closed-outline"
          placeholder="Confirm Password"
          password
          value={form.confirmPassword}
          onChangeText={update("confirmPassword")}
          autoCapitalize="none"
          autoCorrect={false}
          autoComplete="new-password"
          textContentType="newPassword"
          returnKeyType="go"
          onSubmitEditing={() => void handleSubmit()}
          editable={!submitting}
          errorText={errors.confirmPassword}
        />

        {formError ? <Notice tone="error" message={formError} /> : null}

        <Button
          label={submitting ? "Creating Account..." : "Create Account"}
          onPress={() => void handleSubmit()}
          loading={submitting}
          variant="primary"
          style={styles.primary}
        />

        <Text style={styles.note}>
          Creating an account gives you a sign-in only. Access to a business
          workspace is granted separately.
        </Text>
      </View>

      <Pressable
        onPress={() => router.replace("/(auth)/login")}
        disabled={submitting}
        accessibilityRole="link"
        style={styles.switchLink}
      >
        <Text style={styles.switchText}>
          Already have an account? <Text style={styles.switchAction}>Login</Text>
        </Text>
      </Pressable>
    </ScreenContainer>
  );
}

const styles = StyleSheet.create({
  content: {
    flexGrow: 1,
    gap: spacing.lg,
    paddingTop: spacing.sm,
  },
  back: {
    width: 44,
    height: 44,
    alignItems: "center",
    justifyContent: "center",
    marginLeft: -spacing.sm,
    marginBottom: -spacing.xl,
  },
  heading: {
    gap: spacing.xs,
    alignItems: "center",
  },
  title: {
    ...typography.display,
    color: colors.textPrimary,
    textAlign: "center",
  },
  subtitle: {
    ...typography.body,
    color: colors.textSecondary,
    textAlign: "center",
  },
  form: {
    gap: spacing.md,
  },
  primary: {
    marginTop: spacing.sm,
    minHeight: 52,
    borderRadius: radius.md,
  },
  note: {
    ...typography.caption,
    color: colors.textMuted,
    textAlign: "center",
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
