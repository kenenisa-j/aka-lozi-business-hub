import { useRef, useState } from "react";
import { Pressable, StyleSheet, Text, View } from "react-native";
import { useLocalSearchParams, useRouter } from "expo-router";
import { Ionicons } from "@expo/vector-icons";
import { Button, EmptyState, Notice, ScreenContainer } from "@/components/ui";
import { DetailRow, ExpenseScreenHeader, SectionTitle } from "@/features/expenses/components";
import {
  draftFields,
  expenseDraftStore,
  useExpenseDraft,
} from "@/features/expenses/draft-store";
import {
  canSubmitExpenses,
  categoryIcon,
  FUNDING_LABELS,
} from "@/features/expenses/presentation";
import { Chips } from "@/features/procurement/components";
import { saveFundingMethod } from "@/features/expenses/auto-payment";
import { PAYMENT_METHODS, PAYMENT_METHOD_LABELS, type PaymentMethod } from "@/features/expenses/payments";
import { saveExpenseDraft, type PipelineResult } from "@/features/expenses/submit-pipeline";
import { useExpenseContext } from "@/features/expenses/use-expense-data";
import { deleteLocalReceipt, ReceiptPhotoError } from "@/features/expenses/receipts";
import {
  describeExpenseError,
  expenseFieldErrorsFromServer,
  validateExpenseForm,
} from "@/features/expenses/validation";
import { formatDate, formatMoney } from "@/lib/format";
import { connectivity } from "@/offline/connectivity";
import { outbox } from "@/offline/outbox";
import { ApiClientError } from "@/services/api-client";
import { FUNDING_TREATMENTS } from "@/types/expenses";

type ScreenResult = PipelineResult | { kind: "queued"; submit: boolean };
import { colors, radius, spacing, typography } from "@/theme";

/**
 * Section 3 · Page 13 — Expense Review & Submission.
 *
 * Partners: save (POST/PATCH) → set funding treatment → POST submit.
 * Managers: save as draft only (submission is partner-only on the server).
 * Submitting never approves anything: it opens an approval round that needs
 * all three founders' decisions (Section 4).
 */
export default function ReviewExpenseScreen() {
  const router = useRouter();
  const params = useLocalSearchParams<{ from?: string }>();
  const draft = useExpenseDraft();
  const { businessId, role, api } = useExpenseContext();
  const [busy, setBusy] = useState<null | "submit" | "save">(null);
  const [payMethod, setPayMethod] = useState<PaymentMethod>("cash");
  const busyRef = useRef(false);
  const [error, setError] = useState<{ message: string; fieldIssues: boolean } | null>(null);
  const [result, setResult] = useState<ScreenResult | null>(null);

  const mayFinalize = role !== null && canSubmitExpenses(role);

  const finish = (target: "detail" | "list", expenseId?: string) => {
    expenseDraftStore.clear();
    if (target === "detail" && expenseId) {
      router.dismissTo("/(tabs)/expenses");
      router.push({ pathname: "/expenses/[expenseId]", params: { expenseId } });
    } else {
      router.dismissTo("/(tabs)/expenses");
    }
  };

  // ---------------------------------------------------------------- result
  if (result?.kind === "queued") {
    return (
      <ScreenContainer contentStyle={styles.content}>
        <ExpenseScreenHeader />
        <View style={[styles.resultIcon, styles.resultIconQueued]}>
          <Ionicons name="cloud-offline" size={36} color={colors.textOnBrand} />
        </View>
        <Notice
          tone="info"
          title="Saved on this phone. Not sent yet"
          message={
            result.submit
              ? "You're offline. This expense will be sent to all three founders for approval automatically when you're back online. Until then it is not submitted."
              : "You're offline. This draft will be saved to AKA LOZI automatically when you're back online."
          }
        />
        <Button label="See waiting changes" onPress={() => {
          expenseDraftStore.clear();
          router.dismissTo("/(tabs)/expenses");
          router.push("/sync");
        }} />
        <Button label="Back to Expenses" onPress={() => finish("list")} variant="outline" />
      </ScreenContainer>
    );
  }

  if (result) {
    const expenseId = result.kind === "saved" ? result.expense.id : result.expenseId;
    return (
      <ScreenContainer contentStyle={styles.content}>
        <ExpenseScreenHeader />
        <View style={styles.resultIcon}>
          <Ionicons
            name={result.kind === "submitted" ? "paper-plane" : "save"}
            size={36}
            color={colors.textOnBrand}
          />
        </View>
        {result.kind === "submitted" ? (
          <Notice
            tone="success"
            title={
              result.result.idempotent
                ? "Already submitted"
                : "Submitted for founder approval"
            }
            message={
              result.result.idempotent
                ? "This expense was already sent for approval. Nothing new was created."
                : "Sent to all three founders. The expense is approved once all three approve it."
            }
          />
        ) : (
          <Notice
            tone="success"
            title="Saved as draft"
            message={`Draft ${result.expense.referenceNumber} is saved. ${mayFinalize ? "Submit it for approval when ready." : "A founder must send it to all three founders for approval."}`}
          />
        )}
        <Button label="View Expense" onPress={() => finish("detail", expenseId)} />
        <Button label="Back to Expenses" onPress={() => finish("list")} variant="outline" />
      </ScreenContainer>
    );
  }

  const goBack = () => (router.canGoBack() ? router.back() : router.replace("/(tabs)/expenses"));

  if (!draft || draft.businessId !== businessId || !api) {
    return (
      <ScreenContainer>
        <ExpenseScreenHeader onBack={goBack} />
        <EmptyState
          icon="receipt-outline"
          title="No expense to review"
          description="Start a new expense from the Expenses tab."
        />
      </ScreenContainer>
    );
  }

  const fields = draftFields(draft);
  const formErrors = validateExpenseForm(draft.values, draft.category?.id ?? null);
  const formValid = !Object.values(formErrors).some(Boolean);
  const editing = draft.expenseId !== null;
  const receiptCount = draft.receipts?.length ?? 0;

  const edit = () => {
    if (params.from === "form") router.back();
    else router.push("/expenses/new");
  };

  const run = async (submit: boolean) => {
    if (busyRef.current) return; // duplicate tap guard
    if (submit && !draft.fundingTreatment) {
      setError({ message: "Choose how this expense was funded.", fieldIssues: false });
      return;
    }
    busyRef.current = true;
    if (submit && draft.fundingTreatment && draft.fundingTreatment !== "company_funds") {
      const ref = fields.referenceNumber;
      if (ref) await saveFundingMethod(ref, payMethod);
    }
    setBusy(submit ? "submit" : "save");
    setError(null);

    // Offline: keep the expense in the outbox; it is sent (and only then
    // saved/submitted) when AKA LOZI can be reached.
    const queue = () => {
      const current = expenseDraftStore.get();
      if (!current) return;
      const fieldsNow = draftFields(current);
      outbox.enqueue({
        title: `Expense: ${fieldsNow.description || fieldsNow.referenceNumber}`,
        subtitle: `${fieldsNow.amount ? formatMoney(fieldsNow.amount, "ETB") : "No amount"} · ${
          submit ? "Send for approval" : "Save as draft"
        }`,
        operation: { kind: "expense.save", businessId: current.businessId, submit, draft: current },
      });
      setResult({ kind: "queued", submit });
    };

    try {
      if (!connectivity.get().online) {
        queue();
        return;
      }
      setResult(await saveExpenseDraft(api, expenseDraftStore, { submit }));
      // Sent photos are now stored in AKA LOZI; drop the phone copies.
      expenseDraftStore.get()?.receipts?.forEach((r) => {
        if (r.uploaded) deleteLocalReceipt(r.localUri);
      });
    } catch (caught) {
      if (caught instanceof ApiClientError && caught.isConnectivityError) {
        // Any step that already succeeded is recorded in the draft, so the
        // queued retry continues from there without duplicating anything.
        queue();
        return;
      }
      if (caught instanceof ReceiptPhotoError) {
        setError({ message: caught.message, fieldIssues: false });
        return;
      }
      const fieldIssues = Object.keys(expenseFieldErrorsFromServer(caught)).length > 0;
      setError({ message: describeExpenseError(caught), fieldIssues });
    } finally {
      busyRef.current = false;
      setBusy(null);
    }
  };

  return (
    <ScreenContainer contentStyle={styles.content}>
      <ExpenseScreenHeader onBack={busy ? undefined : goBack} />
      <Text style={styles.title} accessibilityRole="header">
        Review Your Expense
      </Text>

      <View style={styles.hero}>
        <View style={styles.heroIcon}>
          <Ionicons
            name={categoryIcon(draft.category?.name)}
            size={30}
            color={colors.brandPrimary}
          />
        </View>
        <View style={styles.heroText}>
          <Text style={styles.heroTitle} numberOfLines={3}>
            {fields.description || "No description"}
          </Text>
          <Text style={styles.heroAmount}>
            {fields.amount ? formatMoney(fields.amount, "ETB") : "No amount"}
          </Text>
          <View style={styles.heroDate}>
            <Ionicons name="calendar-outline" size={14} color={colors.textSecondary} />
            <Text style={styles.heroDateText}>{formatDate(fields.expenseDate)}</Text>
          </View>
        </View>
      </View>

      <View>
        <SectionTitle>Details</SectionTitle>
        <DetailRow label="Category" value={draft.category?.name ?? "Not selected"} />
        <DetailRow label="Reference" value={fields.referenceNumber || "—"} />
        <DetailRow
          label="Receipt"
          value={
            <View style={styles.receiptValue}>
              <Ionicons
                name={receiptCount > 0 ? "image-outline" : "remove-circle-outline"}
                size={16}
                color={receiptCount > 0 ? colors.brandPrimary : colors.textMuted}
              />
              <Text style={styles.receiptText}>
                {receiptCount > 0
                  ? `${receiptCount} photo${receiptCount === 1 ? "" : "s"}`
                  : "Not attached"}
              </Text>
            </View>
          }
        />
        <DetailRow
          label="Status"
          value={editing ? "Editing a saved expense" : "New, not saved yet"}
        />
      </View>

      {!formValid ? (
        <Notice
          tone="warning"
          title="Some details need attention"
          message={Object.values(formErrors).filter(Boolean).join(" ")}
        />
      ) : null}

      {mayFinalize ? (
        <View style={styles.funding}>
          <SectionTitle>Who paid for this?</SectionTitle>
          <Text style={styles.fundingHint}>
            Choose one before you submit. It decides whether the business owes a founder money.
          </Text>
          <View accessibilityRole="radiogroup" style={styles.fundingList}>
            {FUNDING_TREATMENTS.map((option) => {
              const selected = draft.fundingTreatment === option;
              return (
                <Pressable
                  key={option}
                  onPress={() => expenseDraftStore.setFundingTreatment(option)}
                  disabled={busy !== null}
                  accessibilityRole="radio"
                  accessibilityState={{ checked: selected, disabled: busy !== null }}
                  style={[styles.fundingOption, selected && styles.fundingSelected]}
                >
                  <View style={[styles.radio, selected && styles.radioSelected]}>
                    {selected ? <View style={styles.radioDot} /> : null}
                  </View>
                  <View style={styles.fundingText}>
                    <Text style={styles.fundingLabel}>{FUNDING_LABELS[option].label}</Text>
                    <Text style={styles.fundingOptionHint}>{FUNDING_LABELS[option].hint}</Text>
                  </View>
                </Pressable>
              );
            })}
          </View>
          {draft.fundingTreatment && draft.fundingTreatment !== "company_funds" ? (
            <View style={styles.methodBox}>
              <Text style={styles.fundingLabel}>How did you pay?</Text>
              <Chips<PaymentMethod>
                options={PAYMENT_METHODS.map((m) => ({ id: m, label: PAYMENT_METHOD_LABELS[m] }))}
                value={payMethod}
                onChange={setPayMethod}
              />
              <Text style={styles.fundingOptionHint}>
                Once all three founders approve, your payment is recorded for you automatically. You don&apos;t need to do it again.
              </Text>
            </View>
          ) : null}
        </View>
      ) : (
        <Notice
          tone="info"
          message="Your role can save expense drafts. A partner submits drafts for approval by all three founders."
        />
      )}

      {error ? (
        <Notice
          tone="error"
          title={draft.expenseId && !editing ? "Not submitted" : "Couldn't complete"}
          message={`${error.message}${error.fieldIssues ? " Tap Edit to correct the details." : ""}`}
        />
      ) : null}
      {error && draft.expenseId ? (
        <Text style={styles.savedNote}>
          This expense is saved on the server as reference {draft.saved?.referenceNumber ?? fields.referenceNumber}. Retrying won&apos;t create a duplicate.
        </Text>
      ) : null}

      <View style={styles.actions}>
        {mayFinalize ? (
          <Text style={styles.savedNote}>
            Send for Approval shows this expense to all three founders. When all three approve, it is final and your payment is recorded automatically. Save as Draft keeps it private to you so you can send it later.
          </Text>
        ) : null}
        {mayFinalize ? (
          <Button
            label={busy === "submit" ? "Sending..." : "Send for Approval"}
            onPress={() => void run(true)}
            loading={busy === "submit"}
            disabled={!formValid || busy !== null || !draft.fundingTreatment}
          />
        ) : null}
        <Button
          label={busy === "save" ? "Saving..." : "Save as Draft"}
          onPress={() => void run(false)}
          loading={busy === "save"}
          disabled={!formValid || busy !== null}
          variant={mayFinalize ? "outline" : "primary"}
        />
        <Button label="Edit" onPress={edit} disabled={busy !== null} variant="ghost" />
      </View>
    </ScreenContainer>
  );
}

const styles = StyleSheet.create({
  content: {
    gap: spacing.lg,
  },
  title: {
    ...typography.h1,
    color: colors.textPrimary,
    textAlign: "center",
  },
  hero: {
    flexDirection: "row",
    gap: spacing.md,
    padding: spacing.lg,
    borderRadius: radius.lg,
    backgroundColor: colors.waveSageLight,
  },
  heroIcon: {
    width: 52,
    height: 52,
    borderRadius: radius.md,
    backgroundColor: colors.surface,
    alignItems: "center",
    justifyContent: "center",
  },
  heroText: {
    flex: 1,
    gap: spacing.xs,
  },
  heroTitle: {
    ...typography.h3,
    color: colors.textPrimary,
  },
  heroAmount: {
    ...typography.display,
    color: colors.textPrimary,
  },
  heroDate: {
    flexDirection: "row",
    alignItems: "center",
    gap: spacing.xs,
  },
  heroDateText: {
    ...typography.caption,
    color: colors.textSecondary,
  },
  receiptValue: {
    flexDirection: "row",
    alignItems: "center",
    gap: spacing.xs,
  },
  receiptText: {
    ...typography.caption,
    color: colors.textMuted,
  },
  methodBox: { gap: 8 },
  funding: {
    gap: spacing.sm,
  },
  fundingHint: {
    ...typography.caption,
    color: colors.textSecondary,
  },
  fundingList: {
    gap: spacing.sm,
  },
  fundingOption: {
    minHeight: 56,
    flexDirection: "row",
    alignItems: "center",
    gap: spacing.md,
    padding: spacing.md,
    borderRadius: radius.md,
    borderWidth: 1,
    borderColor: colors.border,
    backgroundColor: colors.surface,
  },
  fundingSelected: {
    borderColor: colors.brandPrimary,
    backgroundColor: colors.brandPrimarySoft,
  },
  fundingText: {
    flex: 1,
  },
  fundingLabel: {
    ...typography.bodyMedium,
    color: colors.textPrimary,
  },
  fundingOptionHint: {
    ...typography.caption,
    color: colors.textSecondary,
  },
  radio: {
    width: 22,
    height: 22,
    borderRadius: 11,
    borderWidth: 2,
    borderColor: colors.borderStrong,
    alignItems: "center",
    justifyContent: "center",
  },
  radioSelected: {
    borderColor: colors.brandPrimary,
  },
  radioDot: {
    width: 10,
    height: 10,
    borderRadius: 5,
    backgroundColor: colors.brandPrimary,
  },
  savedNote: {
    ...typography.caption,
    color: colors.textSecondary,
  },
  actions: {
    gap: spacing.sm,
  },
  resultIcon: {
    width: 72,
    height: 72,
    borderRadius: 36,
    backgroundColor: colors.brandPrimary,
    alignItems: "center",
    justifyContent: "center",
    alignSelf: "center",
  },
  resultIconQueued: {
    backgroundColor: colors.textSecondary,
  },
});
