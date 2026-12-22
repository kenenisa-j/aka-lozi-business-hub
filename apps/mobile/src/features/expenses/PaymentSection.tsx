import { useEffect, useMemo, useState } from "react";
import { StyleSheet, Text, View } from "react-native";
import { useRouter } from "expo-router";
import { Badge, Button, LoadingState, Notice } from "@/components/ui";
import { useBusinessResource } from "@/features/dashboard/use-business-resource";
import { useMembers } from "@/features/communication/hooks";
import {
  PAYMENT_METHOD_LABELS,
  amountStillToPay,
  paymentPaths,
  paymentSourceFor,
  recordPayment,
  parseExpensePayments,
  totalPaid,
} from "@/features/expenses/payments";
import { useAuth } from "@/features/auth/AuthProvider";
import {
  autoPaymentKey,
  claimAutoPayment,
  readFundingMethod,
  releaseAutoPayment,
} from "@/features/expenses/auto-payment";
import { useOutbox } from "@/offline/outbox";
import { formatDate, formatMoney } from "@/lib/format";
import type { Expense } from "@/types/expenses";
import { colors, spacing, typography } from "@/theme";

/** Who has paid an approved expense, how much is left, and the button to record a payment. */
export function PaymentSection({
  businessId,
  expense,
  isPartner,
  userId,
  reloadToken,
}: {
  businessId: string | null;
  expense: Expense;
  isPartner: boolean;
  userId: string | null;
  reloadToken: number;
}) {
  const router = useRouter();
  const members = useMembers(businessId, reloadToken);
  const { entries } = useOutbox();
  const { authorizedRequest } = useAuth();
  const [autoToken, setAutoToken] = useState(0);
  const [autoNote, setAutoNote] = useState<string | null>(null);
  const payments = useBusinessResource(
    businessId ? paymentPaths.payments(businessId, expense.id) : null,
    parseExpensePayments,
    reloadToken + autoToken,
  );
  const waiting = useMemo(
    () =>
      entries.filter(
        (e) =>
          e.operation.kind === "api.call" &&
          e.operation.tag === "expense.payment" &&
          e.operation.refId === expense.id,
      ),
    [entries, expense.id],
  );

  const loadedPayments = payments.state.status === "ready" ? payments.state.data : null;
  const waitingCount = waiting.length;
  const treatment = expense.fundingTreatment;
  const mine = Boolean(userId) && expense.createdByUserId === userId;

  // The person who recorded the expense is the one who paid. Once it is
  // approved, record their payment for them, once, so they never do it twice.
  useEffect(() => {
    if (!businessId || !loadedPayments || !treatment || !isPartner || !mine) return;
    if (expense.status !== "approved" || waitingCount > 0) return;
    if (paymentSourceFor(treatment) !== "personal_funds") return;
    const remaining = amountStillToPay(expense.amount, loadedPayments);
    if (remaining === "0.00") return;
    let active = true;
    void (async () => {
      if (!(await claimAutoPayment(expense.id))) return;
      try {
        const method = await readFundingMethod(expense.referenceNumber);
        const outcome = await recordPayment(authorizedRequest, {
          businessId,
          expenseId: expense.id,
          treatment,
          financialAccountId: null,
          paymentMethod: method,
          amount: remaining,
          paymentDate: expense.expenseDate.slice(0, 10),
          externalReference: "",
          notes: "",
          idempotencyKey: autoPaymentKey(expense.id),
          reference: expense.referenceNumber,
        });
        if (!active) return;
        setAutoNote(
          outcome.kind === "sent"
            ? "Your payment was recorded automatically."
            : "Your payment is saved on this phone and will be recorded when you are back online.",
        );
        setAutoToken((n) => n + 1);
      } catch {
        await releaseAutoPayment(expense.id);
      }
    })();
    return () => {
      active = false;
    };
  }, [businessId, loadedPayments, treatment, isPartner, mine, expense, waitingCount, authorizedRequest]);

  if (payments.state.status === "loading") return <LoadingState compact message="Loading payments..." />;
  if (payments.state.status !== "ready") {
    return <Text style={styles.muted}>Payments aren&apos;t available for your role.</Text>;
  }

  const list = payments.state.data;
  const paid = totalPaid(list);
  const left = amountStillToPay(expense.amount, list);
  const source = expense.fundingTreatment ? paymentSourceFor(expense.fundingTreatment) : null;
  // A founder's own payment is recorded automatically (see above); only
  // payments from a business account need this button.
  const canRecord =
    isPartner && expense.status === "approved" && left !== "0.00" && source === "company_account";

  return (
    <View style={styles.wrap}>
      <Text style={styles.summary}>
        Paid {formatMoney(paid, expense.currency)} of {formatMoney(expense.amount, expense.currency)}
        {left !== "0.00" ? ` · ${formatMoney(left, expense.currency)} still to pay` : " · fully paid"}
      </Text>

      {list.length === 0 && waiting.length === 0 ? (
        <Text style={styles.muted}>
          {source === "personal_funds"
            ? "Nobody has recorded paying this yet. The founder who created this expense paid for it. Their payment is recorded automatically once all three founders approve."
            : "No payment has been recorded yet."}
        </Text>
      ) : null}

      {autoNote ? <Notice tone="success" message={autoNote} /> : null}

      {waiting.length > 0 ? (
        <Notice
          tone="info"
          message="A payment is saved on this phone and will be recorded when you're back online."
        />
      ) : null}

      {list.map((p) => (
        <View key={p.id} style={styles.row}>
          <View style={styles.flex}>
            <Text style={styles.name}>
              {formatMoney(p.netAmount, expense.currency)} ·{" "}
              {p.paymentSource === "personal_funds"
                ? `${p.paidByUserId === userId ? "You" : members.nameOf(p.paidByUserId)} (own money)`
                : "Business account"}
            </Text>
            <Text style={styles.muted}>
              {PAYMENT_METHOD_LABELS[p.paymentMethod]} · {formatDate(p.paymentDate)}
              {p.externalReference ? ` · ${p.externalReference}` : ""}
            </Text>
          </View>
          {p.reversalStatus !== "not_reversed" ? <Badge label="Reversed" tone="warning" /> : null}
        </View>
      ))}

      {canRecord ? (
        <Button
          label="Record payment"
          onPress={() =>
            router.push({ pathname: "/expenses/pay/[expenseId]", params: { expenseId: expense.id } })
          }
        />
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: { gap: spacing.sm },
  flex: { flex: 1 },
  summary: { ...typography.bodyMedium, color: colors.textPrimary },
  muted: { ...typography.caption, color: colors.textMuted },
  name: { ...typography.bodyMedium, color: colors.textPrimary },
  row: {
    flexDirection: "row",
    alignItems: "center",
    gap: spacing.md,
    paddingVertical: spacing.sm,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: colors.border,
  },
});
