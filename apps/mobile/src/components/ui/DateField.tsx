import { useState } from "react";
import { Platform, Pressable, StyleSheet, Text, View } from "react-native";
import DateTimePicker, { DateTimePickerAndroid } from "@react-native-community/datetimepicker";
import { Ionicons } from "@expo/vector-icons";
import { formatDate } from "@/lib/format";
import { colors, radius, spacing, typography } from "@/theme";

/** "YYYY-MM-DD" (local) for a Date. */
export function toIsoDate(date: Date): string {
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");
  return `${date.getFullYear()}-${month}-${day}`;
}

/** A local Date for "YYYY-MM-DD"; today when empty or invalid. */
export function fromIsoDate(value: string): Date {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value.trim());
  if (!match) return new Date();
  return new Date(Number(match[1]), Number(match[2]) - 1, Number(match[3]));
}

interface DateFieldProps {
  label: string;
  /** "YYYY-MM-DD", or "" when no date is chosen. */
  value: string;
  onChange: (value: string) => void;
  /** Allow clearing the date (shows an x). */
  optional?: boolean;
  minimumDate?: Date;
  maximumDate?: Date;
  helperText?: string;
  errorText?: string;
  placeholder?: string;
}

/** Date chosen from a calendar, never typed. */
export function DateField({
  label,
  value,
  onChange,
  optional = false,
  minimumDate,
  maximumDate,
  helperText,
  errorText,
  placeholder = "Choose a date",
}: DateFieldProps) {
  const [openIos, setOpenIos] = useState(false);
  const hasValue = value.trim().length > 0;

  const open = () => {
    if (Platform.OS === "android") {
      DateTimePickerAndroid.open({
        value: fromIsoDate(value),
        mode: "date",
        minimumDate,
        maximumDate,
        onChange: (event, date) => {
          if (event.type === "set" && date) onChange(toIsoDate(date));
        },
      });
    } else {
      setOpenIos((current) => !current);
    }
  };

  return (
    <View style={styles.container}>
      <Text style={styles.label}>{label}</Text>
      <View style={[styles.field, Boolean(errorText) && styles.fieldError]}>
        <Pressable
          onPress={open}
          accessibilityRole="button"
          accessibilityLabel={`${label}: ${hasValue ? formatDate(value) : "not chosen"}. Tap to choose a date.`}
          style={styles.main}
        >
          <Ionicons name="calendar-outline" size={20} color={colors.brandPrimary} />
          <Text style={[styles.text, !hasValue && styles.placeholder]}>
            {hasValue ? formatDate(value) : placeholder}
          </Text>
        </Pressable>
        {optional && hasValue ? (
          <Pressable
            onPress={() => onChange("")}
            accessibilityRole="button"
            accessibilityLabel={`Clear ${label}`}
            hitSlop={10}
          >
            <Ionicons name="close-circle" size={20} color={colors.textMuted} />
          </Pressable>
        ) : null}
      </View>
      {openIos && Platform.OS === "ios" ? (
        <DateTimePicker
          value={fromIsoDate(value)}
          mode="date"
          display="inline"
          minimumDate={minimumDate}
          maximumDate={maximumDate}
          onChange={(_event, date) => {
            if (date) onChange(toIsoDate(date));
          }}
        />
      ) : null}
      {errorText ? (
        <Text style={styles.errorText}>{errorText}</Text>
      ) : helperText ? (
        <Text style={styles.helperText}>{helperText}</Text>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  container: { gap: spacing.xs },
  label: { ...typography.label, color: colors.textPrimary },
  field: {
    minHeight: 48,
    flexDirection: "row",
    alignItems: "center",
    gap: spacing.sm,
    paddingHorizontal: spacing.md,
    borderRadius: radius.md,
    borderWidth: 1,
    borderColor: colors.borderStrong,
    backgroundColor: colors.surface,
  },
  fieldError: { borderColor: colors.danger },
  main: { flex: 1, minHeight: 48, flexDirection: "row", alignItems: "center", gap: spacing.sm },
  text: { ...typography.body, color: colors.textPrimary },
  placeholder: { color: colors.textMuted },
  helperText: { ...typography.caption, color: colors.textMuted },
  errorText: { ...typography.caption, color: colors.danger },
});
