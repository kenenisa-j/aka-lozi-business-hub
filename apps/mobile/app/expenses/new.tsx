import { useState } from "react";
import {
  Pressable,
  StyleSheet,
  Text,
  TextInput,
  View,
  type TextInputProps,
} from "react-native";
import { useRouter } from "expo-router";
import { Ionicons } from "@expo/vector-icons";
import { Button, DateField, EmptyState, ScreenContainer } from "@/components/ui";
import { ExpenseScreenHeader } from "@/features/expenses/components";
import { expenseDraftStore, useExpenseDraft } from "@/features/expenses/draft-store";
import { canCreateExpenses, type IconName } from "@/features/expenses/presentation";
import { useExpenseContext } from "@/features/expenses/use-expense-data";
import {
  validateExpenseForm,
  type ExpenseFormErrors,
  type ExpenseFormValues,
} from "@/features/expenses/validation";
import { colors, radius, spacing, typography } from "@/theme";

/**
 * Section 3 · Page 10 — Create (or edit) Expense.
 * Collects the fields required by POST/PATCH expenses. Nothing is sent to the
 * server here; "Continue to Review" validates and opens page 13.
 */
export default function CreateExpenseScreen() {
  const router = useRouter();
  const draft = useExpenseDraft();
  const { businessId, role } = useExpenseContext();
  const [errors, setErrors] = useState<ExpenseFormErrors>({});

  const goBack = () => (router.canGoBack() ? router.back() : router.replace("/(tabs)/expenses"));

  if (!draft || draft.businessId !== businessId) {
    const mayCreate = role !== null && canCreateExpenses(role);
    return (
      <ScreenContainer>
        <ExpenseScreenHeader onBack={goBack} />
        <EmptyState
          icon="receipt-outline"
          title="No expense in progress"
          description={
            mayCreate
              ? "Start a new expense to continue."
              : "Your role in this business can't create expenses."
          }
          actionLabel={mayCreate && businessId ? "Start New Expense" : undefined}
          onAction={
            mayCreate && businessId ? () => expenseDraftStore.startNew(businessId) : undefined
          }
        />
      </ScreenContainer>
    );
  }

  const editing = draft.expenseId !== null;
  const receiptCount = draft.receipts?.length ?? 0;

  const update = (field: keyof ExpenseFormValues) => (value: string) => {
    expenseDraftStore.setValues({ [field]: value });
    if (errors[field]) setErrors((prev) => ({ ...prev, [field]: undefined }));
  };

  const continueToReview = () => {
    const found = validateExpenseForm(draft.values, draft.category?.id ?? null);
    setErrors(found);
    if (Object.values(found).some(Boolean)) return;
    router.push({ pathname: "/expenses/review", params: { from: "form" } });
  };

  return (
    <ScreenContainer keyboardAware contentStyle={styles.content}>
      <ExpenseScreenHeader onBack={goBack} />

      <View style={styles.heading}>
        <Text style={styles.title} accessibilityRole="header">
          {editing ? "Edit Expense" : "Create Expense"}
        </Text>
        <Text style={styles.subtitle}>
          {editing ? "Update this expense before submitting" : "Add a new business expense"}
        </Text>
      </View>

      <View style={styles.form}>
        <FieldCard
          icon="create-outline"
          label="Description"
          value={draft.values.description}
          onChangeText={update("description")}
          placeholder="e.g. Office supplies"
          errorText={errors.description}
          multiline
          maxLength={2000}
        />

        <Pressable
          onPress={() => {
            setErrors((prev) => ({ ...prev, categoryId: undefined }));
            router.push("/expenses/category");
          }}
          accessibilityRole="button"
          accessibilityLabel={`Category: ${draft.category?.name ?? "not selected"}. Select category`}
          style={[styles.card, errors.categoryId ? styles.cardError : null]}
        >
          <FieldIcon icon="pricetag-outline" />
          <View style={styles.cardBody}>
            <Text style={styles.cardLabel}>Category</Text>
            <Text style={draft.category ? styles.cardValue : styles.placeholder}>
              {draft.category?.name ?? "Select category"}
            </Text>
          </View>
          <Ionicons name="chevron-down" size={20} color={colors.textSecondary} />
        </Pressable>
        {errors.categoryId ? <Text style={styles.error}>{errors.categoryId}</Text> : null}

        <FieldCard
          icon="cash-outline"
          label="Amount (ETB)"
          value={draft.values.amount}
          onChangeText={update("amount")}
          placeholder="Enter amount"
          keyboardType="decimal-pad"
          errorText={errors.amount}
        />

        <DateField
          label="Expense date"
          value={draft.values.expenseDate}
          onChange={update("expenseDate")}
          maximumDate={new Date()}
          errorText={errors.expenseDate}
        />

        <FieldCard
          icon="barcode-outline"
          label="Reference number"
          value={draft.values.referenceNumber}
          onChangeText={update("referenceNumber")}
          placeholder="e.g. EXP-20261217-0001"
          autoCapitalize="characters"
          maxLength={120}
          errorText={errors.referenceNumber}
          helperText={editing ? undefined : "Suggested automatically; must be unique."}
        />
      </View>

      <View style={styles.receiptBlock}>
        <Text style={styles.receiptTitle}>
          Add Receipt <Text style={styles.optional}>(Optional)</Text>
        </Text>
        <Pressable
          onPress={() => router.push("/expenses/receipt")}
          accessibilityRole="button"
          accessibilityLabel="Add receipt"
          style={styles.receiptBox}
        >
          <Ionicons
            name={receiptCount > 0 ? "images" : "camera"}
            size={26}
            color={colors.brandPrimary}
          />
          <Text style={styles.receiptText}>
            {receiptCount > 0
              ? `${receiptCount} photo${receiptCount === 1 ? "" : "s"} added\nTap to add or remove`
              : "Tap to take photo\nor choose from gallery"}
          </Text>
        </Pressable>
      </View>

      <Button label="Continue to Review" onPress={continueToReview} style={styles.primary} />
    </ScreenContainer>
  );
}

function FieldIcon({ icon }: { icon: IconName }) {
  return (
    <View style={styles.fieldIcon}>
      <Ionicons name={icon} size={20} color={colors.brandPrimary} />
    </View>
  );
}

function FieldCard({
  icon,
  label,
  errorText,
  helperText,
  ...input
}: TextInputProps & {
  icon: IconName;
  label: string;
  errorText?: string;
  helperText?: string;
}) {
  const [focused, setFocused] = useState(false);
  return (
    <View style={styles.fieldWrap}>
      <View style={[styles.card, focused && styles.cardFocused, errorText ? styles.cardError : null]}>
        <FieldIcon icon={icon} />
        <View style={styles.cardBody}>
          <Text style={styles.cardLabel}>{label}</Text>
          <TextInput
            {...input}
            accessibilityLabel={label}
            accessibilityHint={errorText}
            placeholderTextColor={colors.textMuted}
            onFocus={(event) => {
              setFocused(true);
              input.onFocus?.(event);
            }}
            onBlur={(event) => {
              setFocused(false);
              input.onBlur?.(event);
            }}
            style={styles.input}
          />
        </View>
      </View>
      {errorText ? (
        <Text style={styles.error}>{errorText}</Text>
      ) : helperText ? (
        <Text style={styles.helper}>{helperText}</Text>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  content: {
    gap: spacing.lg,
  },
  heading: {
    gap: 2,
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
  fieldWrap: {
    gap: spacing.xs,
  },
  card: {
    minHeight: 64,
    flexDirection: "row",
    alignItems: "center",
    gap: spacing.md,
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.sm,
    borderRadius: radius.md,
    borderWidth: 1,
    borderColor: colors.border,
    backgroundColor: colors.surface,
  },
  cardFocused: {
    borderColor: colors.brandPrimary,
    borderWidth: 1.5,
  },
  cardError: {
    borderColor: colors.danger,
  },
  fieldIcon: {
    width: 36,
    height: 36,
    borderRadius: radius.sm,
    borderWidth: 1,
    borderColor: colors.border,
    alignItems: "center",
    justifyContent: "center",
  },
  cardBody: {
    flex: 1,
  },
  cardLabel: {
    ...typography.label,
    color: colors.textPrimary,
  },
  cardValue: {
    ...typography.body,
    color: colors.textPrimary,
  },
  placeholder: {
    ...typography.body,
    color: colors.textMuted,
  },
  input: {
    ...typography.body,
    color: colors.textPrimary,
    paddingVertical: 2,
    minHeight: 28,
  },
  error: {
    ...typography.caption,
    color: colors.danger,
  },
  helper: {
    ...typography.caption,
    color: colors.textMuted,
  },
  receiptBlock: {
    gap: spacing.sm,
  },
  receiptTitle: {
    ...typography.label,
    color: colors.textPrimary,
  },
  optional: {
    ...typography.caption,
    color: colors.textMuted,
  },
  receiptBox: {
    minHeight: 84,
    alignItems: "center",
    justifyContent: "center",
    gap: spacing.xs,
    borderRadius: radius.md,
    borderWidth: 1,
    borderStyle: "dashed",
    borderColor: colors.borderStrong,
    backgroundColor: colors.surfaceMuted,
  },
  receiptText: {
    ...typography.caption,
    color: colors.textSecondary,
    textAlign: "center",
  },
  primary: {
    minHeight: 52,
  },
});
