import { useState } from "react";
import { Pressable, StyleSheet, Text, TextInput, View } from "react-native";
import { Button, Notice } from "@/components/ui";
import {
  ANNOUNCEMENT_PRIORITIES,
  PRIORITY_LABELS,
  type AnnouncementPriority,
} from "@/features/communication/model";
import { colors, radius, spacing, typography } from "@/theme";

export interface AnnouncementValues {
  title: string;
  body: string;
  priority: AnnouncementPriority;
}

export function validateAnnouncement(values: AnnouncementValues): {
  title?: string;
  body?: string;
} {
  const errors: { title?: string; body?: string } = {};
  if (!values.title.trim()) errors.title = "Give the announcement a title.";
  else if (values.title.trim().length > 200) errors.title = "Keep the title under 200 characters.";
  if (!values.body.trim()) errors.body = "Write the announcement.";
  else if (values.body.trim().length > 10000) errors.body = "Keep it under 10,000 characters.";
  return errors;
}

/** Shared by Create and Edit. */
export function AnnouncementForm({
  initial,
  submitLabel,
  busy,
  error,
  onSubmit,
}: {
  initial: AnnouncementValues;
  submitLabel: string;
  busy: boolean;
  error: string | null;
  onSubmit: (values: AnnouncementValues) => void;
}) {
  const [values, setValues] = useState(initial);
  const [touched, setTouched] = useState(false);
  const errors = touched ? validateAnnouncement(values) : {};

  return (
    <View style={styles.form}>
      <View style={styles.field}>
        <Text style={styles.label}>Title</Text>
        <TextInput
          value={values.title}
          onChangeText={(title) => setValues((v) => ({ ...v, title }))}
          placeholder="What is this about?"
          placeholderTextColor={colors.textMuted}
          maxLength={200}
          accessibilityLabel="Title"
          style={[styles.input, errors.title ? styles.inputError : null]}
        />
        {errors.title ? <Text style={styles.error}>{errors.title}</Text> : null}
      </View>

      <View style={styles.field}>
        <Text style={styles.label}>Message</Text>
        <TextInput
          value={values.body}
          onChangeText={(body) => setValues((v) => ({ ...v, body }))}
          placeholder="Write the announcement"
          placeholderTextColor={colors.textMuted}
          multiline
          maxLength={10000}
          accessibilityLabel="Message"
          style={[styles.input, styles.multiline, errors.body ? styles.inputError : null]}
        />
        {errors.body ? <Text style={styles.error}>{errors.body}</Text> : null}
      </View>

      <View style={styles.field}>
        <Text style={styles.label}>Priority</Text>
        <View style={styles.chips} accessibilityRole="radiogroup">
          {ANNOUNCEMENT_PRIORITIES.map((p) => {
            const on = values.priority === p;
            return (
              <Pressable
                key={p}
                onPress={() => setValues((v) => ({ ...v, priority: p }))}
                accessibilityRole="radio"
                accessibilityState={{ selected: on }}
                style={[styles.chip, on && styles.chipOn]}
              >
                <Text style={[styles.chipText, on && styles.chipTextOn]}>
                  {PRIORITY_LABELS[p]}
                </Text>
              </Pressable>
            );
          })}
        </View>
      </View>

      {error ? <Notice tone="error" message={error} /> : null}

      <Button
        label={submitLabel}
        loading={busy}
        onPress={() => {
          setTouched(true);
          const found = validateAnnouncement(values);
          if (!found.title && !found.body) onSubmit(values);
        }}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  form: { gap: spacing.lg },
  field: { gap: spacing.xs },
  label: { ...typography.label, color: colors.textPrimary },
  input: {
    minHeight: 48,
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.sm,
    borderRadius: radius.md,
    borderWidth: 1,
    borderColor: colors.border,
    backgroundColor: colors.surface,
    ...typography.body,
    color: colors.textPrimary,
  },
  multiline: { minHeight: 160, textAlignVertical: "top" },
  inputError: { borderColor: colors.danger },
  error: { ...typography.caption, color: colors.danger },
  chips: { flexDirection: "row", gap: spacing.sm },
  chip: {
    minHeight: 44,
    paddingHorizontal: spacing.lg,
    borderRadius: radius.pill,
    borderWidth: 1,
    borderColor: colors.border,
    backgroundColor: colors.surface,
    justifyContent: "center",
  },
  chipOn: { backgroundColor: colors.brandPrimary, borderColor: colors.brandPrimary },
  chipText: { ...typography.label, color: colors.textPrimary },
  chipTextOn: { color: colors.textOnBrand },
});
