import { useMemo, useState } from "react";
import { Pressable, StyleSheet, Text, TextInput, View } from "react-native";
import { useLocalSearchParams, useRouter } from "expo-router";
import { Ionicons } from "@expo/vector-icons";
import { useAuth } from "@/features/auth/AuthProvider";
import { Button, DateField, ErrorState, LoadingState, Notice, ScreenContainer } from "@/components/ui";
import { parseFinancialAccounts } from "@/features/dashboard/parsers";
import { useBusinessResource } from "@/features/dashboard/use-business-resource";
import { ExpenseScreenHeader } from "@/features/expenses/components";
import { expensePath } from "@/features/expenses/expenses-api";
import { parseExpenseEnvelope } from "@/features/expenses/parsers";
import {
  PAYMENT_METHODS,
  PAYMENT_METHOD_LABELS,
  amountStillToPay,
  isValidPaymentAmount,
  parseExpensePayments,
  paymentConsequence,
  paymentPaths,
  paymentSourceFor,
  recordPayment,
  type PaymentMethod,
} from "@/features/expenses/payments";
import { FUNDING_LABELS } from "@/features/expenses/presentation";
import { useExpenseContext } from "@/features/expenses/use-expense-data";
import { newClientId, describeCommunicationError } from "@/features/communication/api";
import { newIdempotencyKey } from "@/features/expenses/validation";
import { useSafeBack } from "@/hooks/use-safe-back";
import { formatMoney } from "@/lib/format";
import { colors, radius, spacing, typography } from "@/theme";

function today(): string {
  const d = new Date();
  const month = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return `${d.getFullYear()}-${month}-${day}`;
}

/**
 * Record who paid an approved expense. This is the step that moves money:
 * from a business account, or from a founder's own pocket (which is what makes
 * the business owe that founder, or counts as their investment).
 */
export default function PayExpenseScreen() {
  const router = useRouter();
  const { expenseId } = useLocalSearchParams<{ expenseId: string }>();
  const goBack = useSafeBack({ pathname: "/expenses/[expenseId]", params: { expenseId: expenseId ?? "" } });
  const { businessId, role } = useExpenseContext();
  const { authorizedRequest: request } = useAuth();
  // One key per opening of this screen: a double tap or a resend can't pay twice.
  const [idempotencyKey] = useState(() => `${newIdempotencyKey()}-${newClientId().slice(0, 8)}`);

  const expense = useBusinessResource(
    businessId && expenseId ? expensePath(businessId, expenseId) : null,
    parseExpenseEnvelope,
    0,
  );
  const payments = useBusinessResource(
    businessId && expenseId ? paymentPaths.payments(businessId, expenseId) : null,
    parseExpensePayments,
    0,
  );
  const accounts = useBusinessResource(
    businessId ? paymentPaths.accounts(businessId) : null,
    parseFinancialAccounts,
    0,
  );

  const [accountId, setAccountId] = useState<string | null>(null);
  const [method, setMethod] = useState<PaymentMethod>("cash");
  const [amount, setAmount] = useState<string | null>(null);
  const [date, setDate] = useState(today);
  const [reference, setReference] = useState("");
  const [notes, setNotes] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [queued, setQueued] = useState(false);

  const data = expense.state.status === "ready" ? expense.state.data : null;
  const paid = payments.state.status === "ready" ? payments.state.data : null;
  const remaining = useMemo(
    () => (data && paid ? amountStillToPay(data.amount, paid) : null),
    [data, paid],
  );
  const activeAccounts = useMemo(
    () =>
      accounts.state.status === "ready"
        ? accounts.state.data.filter((a) => a.isActive && a.currency === "ETB")
        : [],
    [accounts.state],
  );

  const treatment = data?.fundingTreatment ?? null;
  const fromCompany = treatment ? paymentSourceFor(treatment) === "company_account" : false;
  const amountText = amount ?? remaining ?? "";
  const effectiveAccount = accountId ?? (activeAccounts.length === 1 ? (activeAccounts[0]?.id ?? null) : null);

  const submit = () => {
    if (!businessId || !expenseId || !data || !treatment || remaining === null) return;
    if (!isValidPaymentAmount(amountText, remaining)) {
      setError(`Enter an amount above 0 and no more than ${formatMoney(remaining, data.currency)}.`);
      return;
    }
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date.trim())) {
      setError("Choose the date you paid.");
      return;
    }
    if (fromCompany && !effectiveAccount) {
      setError("Choose which business account the money came from.");
      return;
    }
    setBusy(true);
    setError(null);
    recordPayment(request, {
      businessId,
      expenseId,
      treatment,
      financialAccountId: effectiveAccount,
      paymentMethod: method,
      amount: amountText,
      paymentDate: date.trim(),
      externalReference: reference,
      notes,
      idempotencyKey,
      reference: data.referenceNumber,
    })
      .then((outcome) => {
        if (outcome.kind === "sent") goBack();
        else setQueued(true);
      })
      .catch((caught: unknown) => setError(describeCommunicationError(caught)))
      .finally(() => setBusy(false));
  };

  return (
    <ScreenContainer contentStyle={styles.content} keyboardAware>
      <ExpenseScreenHeader onBack={goBack} />
      <Text style={styles.title} accessibilityRole="header">
        Record payment
      </Text>

      {role !== "partner" ? (
        <Notice tone="warning" message="Only founding partners can record who paid an expense." />
      ) : expense.state.status === "loading" || payments.state.status === "loading" ? (
        <LoadingState message="Loading..." />
      ) : expense.state.status === "error" ? (
        <ErrorState message={expense.state.message} />
      ) : payments.state.status === "error" ? (
        <ErrorState message={payments.state.message} />
      ) : !data || !treatment ? (
        <Notice tone="warning" message="This expense has no payment source set yet." />
      ) : data.status !== "approved" ? (
        <Notice
          tone="info"
          message="Payments can only be recorded once all three founders have approved the expense."
        />
      ) : queued ? (
        <Notice
          tone="info"
          title="Saved on this phone"
          message="You're offline. This payment is not recorded yet. It will be sent automatically when you're back online."
        />
      ) : remaining === "0.00" ? (
        <Notice tone="success" message="This expense is already fully paid." />
      ) : (
        <>
          <View style={styles.card}>
            <Text style={styles.label}>{data.description}</Text>
            <Text style={styles.value}>
              {formatMoney(data.amount, data.currency)} · still to pay{" "}
              {formatMoney(remaining ?? "0.00", data.currency)}
            </Text>
            <Text style={styles.muted}>{FUNDING_LABELS[treatment].label}</Text>
          </View>

          <Notice
            tone="info"
            title={fromCompany ? "Paid from a business account" : "You paid from your own pocket"}
            message={paymentConsequence(treatment)}
          />

          {fromCompany ? (
            <View style={styles.field}>
              <Text style={styles.label}>Which business account?</Text>
              {accounts.state.status === "loading" ? (
                <LoadingState compact message="Loading accounts..." />
              ) : activeAccounts.length === 0 ? (
                <Notice
                  tone="warning"
                  message="There is no active business account in ETB yet, so company money can't be recorded."
                />
              ) : (
                activeAccounts.map((a) => {
                  const on = effectiveAccount === a.id;
                  return (
                    <Pressable
                      key={a.id}
                      onPress={() => setAccountId(a.id)}
                      accessibilityRole="radio"
                      accessibilityState={{ selected: on }}
                      style={[styles.option, on && styles.optionOn]}
                    >
                      <Ionicons
                        name={on ? "radio-button-on" : "radio-button-off"}
                        size={22}
                        color={on ? colors.brandPrimary : colors.textMuted}
                      />
                      <Text style={styles.optionText}>{a.name}</Text>
                    </Pressable>
                  );
                })
              )}
            </View>
          ) : null}

          <View style={styles.field}>
            <Text style={styles.label}>How was it paid?</Text>
            <View style={styles.chips}>
              {PAYMENT_METHODS.map((m) => {
                const on = method === m;
                return (
                  <Pressable
                    key={m}
                    onPress={() => setMethod(m)}
                    accessibilityRole="radio"
                    accessibilityState={{ selected: on }}
                    style={[styles.chip, on && styles.chipOn]}
                  >
                    <Text style={[styles.chipText, on && styles.chipTextOn]}>
                      {PAYMENT_METHOD_LABELS[m]}
                    </Text>
                  </Pressable>
                );
              })}
            </View>
          </View>

          <View style={styles.field}>
            <Text style={styles.label}>Amount paid (ETB)</Text>
            <TextInput
              value={amountText}
              onChangeText={setAmount}
              keyboardType="decimal-pad"
              accessibilityLabel="Amount paid"
              style={styles.input}
            />
            <Text style={styles.muted}>You can pay part now and the rest later.</Text>
          </View>

          <DateField label="Date paid" value={date} onChange={setDate} maximumDate={new Date()} />

          <View style={styles.field}>
            <Text style={styles.label}>Reference (optional)</Text>
            <TextInput
              value={reference}
              onChangeText={setReference}
              placeholder="Receipt or transfer number"
              placeholderTextColor={colors.textMuted}
              accessibilityLabel="Reference"
              style={styles.input}
            />
          </View>

          <View style={styles.field}>
            <Text style={styles.label}>Note (optional)</Text>
            <TextInput
              value={notes}
              onChangeText={setNotes}
              multiline
              accessibilityLabel="Note"
              style={[styles.input, styles.multiline]}
            />
          </View>

          {error ? <Notice tone="error" message={error} /> : null}

          <Button label="Record payment" loading={busy} onPress={submit} />
        </>
      )}
    </ScreenContainer>
  );
}

const styles = StyleSheet.create({
  content: { gap: spacing.lg },
  title: { ...typography.display, color: colors.textPrimary },
  card: {
    gap: spacing.xs,
    padding: spacing.lg,
    borderRadius: radius.lg,
    borderWidth: 1,
    borderColor: colors.border,
    backgroundColor: colors.surface,
  },
  field: { gap: spacing.xs },
  label: { ...typography.label, color: colors.textPrimary },
  value: { ...typography.body, color: colors.textPrimary },
  muted: { ...typography.caption, color: colors.textMuted },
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
  multiline: { minHeight: 90, textAlignVertical: "top" },
  option: {
    minHeight: 52,
    flexDirection: "row",
    alignItems: "center",
    gap: spacing.md,
    paddingHorizontal: spacing.md,
    borderRadius: radius.md,
    borderWidth: 1,
    borderColor: colors.border,
    backgroundColor: colors.surface,
  },
  optionOn: { borderColor: colors.brandPrimary, backgroundColor: colors.brandPrimarySoft },
  optionText: { ...typography.bodyMedium, color: colors.textPrimary },
  chips: { flexDirection: "row", flexWrap: "wrap", gap: spacing.sm },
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
