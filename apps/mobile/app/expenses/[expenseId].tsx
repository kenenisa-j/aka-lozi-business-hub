import { useCallback, useMemo, useState } from "react";
import { RefreshControl, StyleSheet, Text, View } from "react-native";
import { useLocalSearchParams, useRouter } from "expo-router";
import { Ionicons } from "@expo/vector-icons";
import { Badge, Button, ErrorState, LoadingState, Notice, ScreenContainer } from "@/components/ui";
import {
  useBusinessResource,
  type ResourceState,
} from "@/features/dashboard/use-business-resource";
import { DetailRow, ExpenseScreenHeader, SectionTitle } from "@/features/expenses/components";
import { expenseDraftStore } from "@/features/expenses/draft-store";
import { ReceiptGallery } from "@/features/expenses/ReceiptGallery";
import { expensePath, businessPath } from "@/features/expenses/expenses-api";
import {
  parseApprovalRounds,
  parseCategoryList,
  parseExpenseEnvelope,
} from "@/features/expenses/parsers";
import {
  canEditExpense,
  canSubmitExpenses,
  canViewApprovalHistory,
  categoryIcon,
  FUNDING_LABELS,
  STATUS_PRESENTATION,
} from "@/features/expenses/presentation";
import { PaymentSection } from "@/features/expenses/PaymentSection";
import { useExpenseContext, useReloadOnRefocus } from "@/features/expenses/use-expense-data";
import { formatDate, formatMoney, humanizeEnum } from "@/lib/format";
import type { ApprovalRound, Expense } from "@/types/expenses";
import { colors, radius, spacing, typography } from "@/theme";

/**
 * Section 3 · Page 9 — Expense Details.
 * Data: GET expenses/{id}, GET expense-categories, and (partners only)
 * GET expenses/{id}/approvals for founder decisions.
 */
export default function ExpenseDetailsScreen() {
  const router = useRouter();
  const { expenseId } = useLocalSearchParams<{ expenseId: string }>();
  const { businessId, role, userId } = useExpenseContext();
  const [reloadToken, setReloadToken] = useState(0);
  const reload = useCallback(() => setReloadToken((token) => token + 1), []);
  useReloadOnRefocus(reload);

  const base = businessId && expenseId ? { businessId, expenseId } : null;
  const expense = useBusinessResource(
    base ? expensePath(base.businessId, base.expenseId) : null,
    parseExpenseEnvelope,
    reloadToken,
  );
  const categories = useBusinessResource(
    base ? businessPath(base.businessId, "expense-categories") : null,
    parseCategoryList,
    reloadToken,
  );
  const showApprovals = role !== null && canViewApprovalHistory(role);
  const approvals = useBusinessResource(
    base && showApprovals ? expensePath(base.businessId, base.expenseId, "approvals") : null,
    parseApprovalRounds,
    reloadToken,
  );

  const categoryName = useMemo(() => {
    if (expense.state.status !== "ready" || categories.state.status !== "ready") return null;
    const id = expense.state.data.categoryId;
    return categories.state.data.find((category) => category.id === id)?.name ?? null;
  }, [expense.state, categories.state]);

  const goBack = () => (router.canGoBack() ? router.back() : router.replace("/(tabs)/expenses"));

  const header = <ExpenseScreenHeader onBack={goBack} />;

  if (expense.state.status !== "ready") {
    return (
      <ScreenContainer>
        {header}
        {expense.state.status === "loading" ? (
          <LoadingState message="Loading expense..." />
        ) : expense.state.status === "forbidden" ? (
          <Notice tone="warning" title="No access" message={expense.state.message} />
        ) : (
          <ErrorState
            title="Couldn't load this expense"
            message={expense.state.message}
            onRetry={reload}
          />
        )}
        <Button label="Back" onPress={goBack} variant="outline" />
      </ScreenContainer>
    );
  }

  const data = expense.state.data;
  const status = STATUS_PRESENTATION[data.status];
  const editable = role !== null && userId !== null && canEditExpense(data, role, userId);
  const submittable = editable && role !== null && canSubmitExpenses(role);

  const openFlow = (target: "/expenses/new" | "/expenses/review") => {
    if (!businessId) return;
    expenseDraftStore.startEdit(businessId, data, categoryName);
    router.push(target);
  };

  return (
    <ScreenContainer
      contentStyle={styles.content}
      refreshControl={
        <RefreshControl
          refreshing={expense.isRefreshing}
          onRefresh={reload}
          colors={[colors.brandPrimary]}
          tintColor={colors.brandPrimary}
        />
      }
    >
      {header}

      <View style={styles.hero}>
        <View style={styles.heroIcon}>
          <Ionicons name={categoryIcon(categoryName)} size={28} color={colors.textOnBrand} />
        </View>
        <View style={styles.heroText}>
          <View style={styles.heroTop}>
            <Text style={styles.heroTitle} numberOfLines={3}>
              {data.description}
            </Text>
            <Badge label={status.label} tone={status.tone} />
          </View>
          <Text style={styles.heroAmount}>{formatMoney(data.amount, data.currency)}</Text>
          <View style={styles.heroDate}>
            <Ionicons name="calendar-outline" size={14} color={colors.textSecondary} />
            <Text style={styles.heroDateText}>{formatDate(data.expenseDate)}</Text>
          </View>
        </View>
      </View>

      <View>
        <SectionTitle>Details</SectionTitle>
        <DetailRow
          label="Category"
          value={
            categoryName ??
            (categories.state.status === "loading" ? "Loading..." : "Unknown category")
          }
        />
        <DetailRow label="Reference" value={data.referenceNumber} />
        <DetailRow label="Description" value={data.description} />
        <DetailRow
          label="Created by"
          value={data.createdByUserId === userId ? "You" : "Another member"}
        />
        <DetailRow
          label="Funding"
          value={data.fundingTreatment ? FUNDING_LABELS[data.fundingTreatment].label : "Not set"}
        />
        <DetailRow
          label="Payment"
          value={data.paymentStatus ? humanizeEnum(data.paymentStatus) : "—"}
        />
        <DetailRow label="Revision" value={String(data.revisionNumber)} />
      </View>

      <View style={styles.block}>
        <SectionTitle>Receipt</SectionTitle>
        {base ? (
          <ReceiptGallery
            businessId={base.businessId}
            expenseId={data.id}
            referenceNumber={data.referenceNumber}
            status={data.status}
            userId={userId}
            reloadToken={reloadToken}
          />
        ) : null}
      </View>

      <View style={styles.block}>
        <SectionTitle>Approval</SectionTitle>
        <ApprovalSummary
          expense={data}
          showHistory={showApprovals}
          rounds={approvals.state}
          userId={userId}
        />
      </View>

      {data.status === "approved" || data.status === "posted" ? (
        <View style={styles.block}>
          <SectionTitle>Payment</SectionTitle>
          <PaymentSection
            businessId={businessId}
            expense={data}
            isPartner={role === "partner"}
            userId={userId}
            reloadToken={reloadToken}
          />
        </View>
      ) : null}

      <View style={styles.actions}>
        {submittable ? (
          <Button label="Review & Submit" onPress={() => openFlow("/expenses/review")} />
        ) : null}
        {editable ? (
          <Button label="Edit" onPress={() => openFlow("/expenses/new")} variant="outline" />
        ) : null}
        <Button label="Back" onPress={goBack} variant={editable ? "ghost" : "primary"} />
      </View>
    </ScreenContainer>
  );
}

const STATUS_EXPLAINER: Record<Expense["status"], string> = {
  draft: "Draft — not yet submitted. A partner submits it for approval by all three founders.",
  pending_approval: "Waiting for all three founders to approve.",
  approved: "Approved by all three founders.",
  posted: "Approved and recorded in the ledger.",
  rejected: "Rejected by a founder. It can be edited and resubmitted.",
  voided: "This expense was voided.",
};

function ApprovalSummary({
  expense,
  showHistory,
  rounds,
  userId,
}: {
  expense: Expense;
  showHistory: boolean;
  rounds: ResourceState<ApprovalRound[]>;
  userId: string | null;
}) {
  const explainer = <Text style={styles.explainer}>{STATUS_EXPLAINER[expense.status]}</Text>;

  if (!showHistory) {
    return (
      <View style={styles.approvalBlock}>
        {explainer}
        <Text style={styles.muted}>Individual founder decisions are visible to partners.</Text>
      </View>
    );
  }
  if (rounds.status === "loading") return <LoadingState compact message="Loading approvals..." />;
  if (rounds.status === "forbidden" || rounds.status === "error") {
    return (
      <View style={styles.approvalBlock}>
        {explainer}
        <Text style={styles.muted}>{rounds.message}</Text>
      </View>
    );
  }

  const latest = rounds.data[0];
  if (!latest) {
    return <View style={styles.approvalBlock}>{explainer}</View>;
  }
  const names = new Map(
    latest.allocations.map((allocation) => [
      allocation.founderUserId,
      allocation.founderNameSnapshot,
    ]),
  );

  return (
    <View style={styles.approvalBlock}>
      {explainer}
      <Text style={styles.muted}>
        Round for revision {latest.revisionNumber} · {humanizeEnum(latest.status)} · submitted{" "}
        {formatDate(latest.submittedAt)}
      </Text>
      {latest.approvals.map((approval) => {
        const name =
          approval.founderUserId === userId
            ? "You"
            : (names.get(approval.founderUserId) ?? "Founder");
        const tone =
          approval.decision === "approved"
            ? "success"
            : approval.decision === "rejected"
              ? "danger"
              : "warning";
        return (
          <View key={approval.founderUserId} style={styles.founderRow}>
            <View style={styles.founderText}>
              <Text style={styles.founderName}>{name}</Text>
              {approval.comment ? (
                <Text style={styles.muted}>&ldquo;{approval.comment}&rdquo;</Text>
              ) : null}
            </View>
            <Badge label={humanizeEnum(approval.decision)} tone={tone} />
          </View>
        );
      })}
    </View>
  );
}

const styles = StyleSheet.create({
  content: {
    gap: spacing.xl,
  },
  hero: {
    flexDirection: "row",
    gap: spacing.md,
    padding: spacing.lg,
    borderRadius: radius.lg,
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.border,
  },
  heroIcon: {
    width: 52,
    height: 52,
    borderRadius: 26,
    backgroundColor: colors.brandPrimary,
    alignItems: "center",
    justifyContent: "center",
  },
  heroText: {
    flex: 1,
    gap: spacing.xs,
  },
  heroTop: {
    flexDirection: "row",
    alignItems: "flex-start",
    gap: spacing.sm,
  },
  heroTitle: {
    ...typography.h3,
    color: colors.textPrimary,
    flex: 1,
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
  block: {
    gap: spacing.md,
  },
  approvalBlock: {
    gap: spacing.sm,
  },
  explainer: {
    ...typography.body,
    color: colors.textPrimary,
  },
  muted: {
    ...typography.caption,
    color: colors.textMuted,
  },
  founderRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: spacing.md,
    paddingVertical: spacing.sm,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: colors.border,
  },
  founderText: {
    flex: 1,
    gap: 2,
  },
  founderName: {
    ...typography.bodyMedium,
    color: colors.textPrimary,
  },
  actions: {
    gap: spacing.sm,
  },
});
