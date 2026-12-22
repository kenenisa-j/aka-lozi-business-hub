import { useState, type ComponentProps, type Ref } from "react";
import {
  Pressable,
  StyleSheet,
  Text,
  TextInput,
  View,
  type TextInputInstance,
  type TextInputProps,
} from "react-native";
import { Ionicons } from "@expo/vector-icons";
import { colors, radius, spacing, typography } from "@/theme";

type IconName = ComponentProps<typeof Ionicons>["name"];

interface TextFieldProps extends Omit<TextInputProps, "secureTextEntry"> {
  /** Leading icon, as in the Section 1 auth designs. */
  icon: IconName;
  /** Placeholder doubles as the visible label; also used for screen readers. */
  placeholder: string;
  errorText?: string;
  helperText?: string;
  /** Password field: masked, with a show/hide toggle. */
  password?: boolean;
  ref?: Ref<TextInputInstance>;
}

/** Icon-led text input used by the authentication screens. */
export function TextField({
  icon,
  placeholder,
  errorText,
  helperText,
  password = false,
  style,
  ref,
  ...rest
}: TextFieldProps) {
  const [focused, setFocused] = useState(false);
  const [revealed, setRevealed] = useState(false);
  const hasError = Boolean(errorText);

  return (
    <View style={styles.container}>
      <View
        style={[
          styles.field,
          focused && styles.fieldFocused,
          hasError && styles.fieldError,
        ]}
      >
        <Ionicons
          name={icon}
          size={20}
          color={focused ? colors.brandPrimary : colors.textMuted}
        />
        <TextInput
          {...rest}
          ref={ref}
          placeholder={placeholder}
          accessibilityLabel={rest.accessibilityLabel ?? placeholder}
          accessibilityHint={errorText}
          placeholderTextColor={colors.textMuted}
          secureTextEntry={password && !revealed}
          onFocus={(event) => {
            setFocused(true);
            rest.onFocus?.(event);
          }}
          onBlur={(event) => {
            setFocused(false);
            rest.onBlur?.(event);
          }}
          style={[styles.input, style]}
        />
        {password ? (
          <Pressable
            onPress={() => setRevealed((value) => !value)}
            accessibilityRole="button"
            accessibilityLabel={revealed ? "Hide password" : "Show password"}
            hitSlop={8}
            style={styles.toggle}
          >
            <Ionicons
              name={revealed ? "eye-outline" : "eye-off-outline"}
              size={22}
              color={colors.textSecondary}
            />
          </Pressable>
        ) : null}
      </View>
      {errorText ? (
        <Text style={styles.errorText}>{errorText}</Text>
      ) : helperText ? (
        <Text style={styles.helperText}>{helperText}</Text>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    gap: spacing.xs,
  },
  field: {
    minHeight: 52,
    flexDirection: "row",
    alignItems: "center",
    gap: spacing.md,
    borderRadius: radius.md,
    borderWidth: 1,
    borderColor: colors.border,
    backgroundColor: colors.surface,
    paddingLeft: spacing.lg,
    paddingRight: spacing.xs,
  },
  fieldFocused: {
    borderColor: colors.brandPrimary,
    borderWidth: 1.5,
  },
  fieldError: {
    borderColor: colors.danger,
  },
  input: {
    flex: 1,
    minHeight: 50,
    paddingVertical: spacing.sm,
    paddingRight: spacing.md,
    ...typography.body,
    color: colors.textPrimary,
  },
  toggle: {
    width: 44,
    height: 44,
    alignItems: "center",
    justifyContent: "center",
  },
  helperText: {
    ...typography.caption,
    color: colors.textMuted,
  },
  errorText: {
    ...typography.caption,
    color: colors.danger,
  },
});
