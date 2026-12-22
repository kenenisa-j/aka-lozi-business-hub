import { useCallback, useRef, useState } from "react";
import { Pressable, StyleSheet, Text, View } from "react-native";
import {
  useFocusEffect,
  useLocalSearchParams,
  useRouter,
} from "expo-router";
import { Ionicons } from "@expo/vector-icons";
import {
  Badge,
  Button,
  Card,
  EmptyState,
  ErrorState,
  LoadingState,
  Notice,
  ScreenContainer,
  type BadgeTone,
  BrandHeader,
} from "@/components/ui";
import { useSafeBack } from "@/hooks/use-safe-back";
import { useAuth, useSignedInAccount } from "@/features/auth/AuthProvider";
import {
  countRoundApprovals,
  describeDecisionError,
  findCurrentRevisionRound,
  founderDisplayName,
  parseApprovalDecisionResponse,
  parseApprovalRoundsResponse,
  parseBusinessMembersEnvelope,
  parseExpenseCategoriesResponse,
  parseExpenseDetailResponse,
} from "@/features/approvals/parsers";
import { useBusinessResource } from "@/features/dashboard/use-business-resource";
import { formatDate, formatMoney, humanizeEnum } from "@/lib/format";
import { connectivity } from "@/offline/connectivity";
import { useOutbox } from "@/offline/outbox";
import { findQueuedDecision, queueExpenseDecision } from "@/offline/queue-actions";
import { ApiClientError } from "@/services/api-client";
import { colors, radius, spacing, typography } from "@/theme";
import type { Expense, FundingTreatment } from "@/types/expenses";
import { FUNDING_LABELS } from "@/features/expenses/presentation";
import { PaymentSection } from "@/features/expenses/PaymentSection";
import { ReceiptGallery } from "@/features/expenses/ReceiptGallery";

const STATUS_TONE: Record<string, BadgeTone> = {
  draft: "neutral",
  pending_approval: "warning",
  approved: "success",
  posted: "success",
  rejected: "danger",
  voided: "neutral",
};

const DECISION_TONE: Record<string, BadgeTone> = {
  pending: "warning",
  approved: "success",
  rejected: "danger",
  superseded: "neutral",
};

export default function ApprovalRequestDetailsScreen() {
  const router = useRouter();
  const goBack = useSafeBack("/(tabs)/approvals");
  const { expenseId } = useLocalSearchParams<{ expenseId: string }>();
  const account = useSignedInAccount();
  const { activeMembership, authorizedRequest } = useAuth();
  const [reloadToken, setReloadToken] = useState(0);
  const [submitting, setSubmitting] = useState(false);
  // Synchronous guard: blocks a second tap before React re-renders.
  const submittingRef = useRef(false);
  const [actionError, setActionError] = useState<string | null>(null);
  const outboxSnapshot = useOutbox();

  const businessId = activeMembership?.businessId ?? null;
  const base =
    businessId && expenseId
      ? `/api/v1/businesses/${encodeURIComponent(businessId)}`
      : null;
  const isPartner = activeMembership?.role === "partner";

  const expenseRes = useBusinessResource(
    base && expenseId
      ? `${base}/expenses/${encodeURIComponent(expenseId)}`
      : null,
    parseExpenseDetailResponse,
    reloadToken,
  );
  const roundsRes = useBusinessResource(
    base && expenseId && isPartner
      ? `${base}/expenses/${encodeURIComponent(expenseId)}/approvals`
      : null,
    parseApprovalRoundsResponse,
    reloadToken,
  );
  const membersRes = useBusinessResource(
    businessId ? `/api/businesses/${encodeURIComponent(businessId)}` : null,
    parseBusinessMembersEnvelope,
    reloadToken,
  );
  const categoriesRes = useBusinessResource(
    base ? `${base}/expense-categories` : null,
    parseExpenseCategoriesResponse,
    reloadToken,
  );

  useFocusEffect(
    useCallback(() => {
      setReloadToken((n) => n + 1);
    }, []),
  );

  if (!account || !activeMembership || !expenseId) {
    return null;
  }

  const memberNameById = new Map<string, string>(
    membersRes.state.status === "ready"
      ? membersRes.state.data.map((m) => [m.userId, m.fullName])
      : [],
  );
  const categoryNameById = new Map<string, string>(
    categoriesRes.state.status === "ready"
      ? categoriesRes.state.data.map((c) => [c.id, c.name])
      : [],
  );

  const expense =
    expenseRes.state.status === "ready" ? expenseRes.state.data : null;
  const rounds =
    roundsRes.state.status === "ready" ? roundsRes.state.data : [];
  const currentRound = expense
    ? findCurrentRevisionRound(rounds, expense.revisionNumber)
    : null;
  const counts = countRoundApprovals(currentRound);
  const funding: FundingTreatment | null = (() => {
    const raw = expense?.fundingTreatment ?? currentRound?.fundingTreatment ?? null;
    return raw && raw in FUNDING_LABELS ? (raw as FundingTreatment) : null;
  })();
  const paymentExpense: Expense | null = expense
    ? {
        ...expense,
        categoryId: expense.categoryId ?? "",
        createdByUserId: expense.createdByUserId ?? "",
        status: expense.status as Expense["status"],
        fundingTreatment: funding,
        paymentStatus: null,
        updatedAt: null,
      }
    : null;

  const myApproval = currentRound?.approvals.find(
    (a) => a.founderUserId === account.user.id,
  );
  const queuedDecision = expense
    ? findQueuedDecision(outboxSnapshot, expense.id, currentRound?.id ?? null)
    : null;
  const canDecide =
    isPartner &&
    !queuedDecision &&
    expense?.status === "pending_approval" &&
    currentRound !== null &&
    currentRound.status === "pending" &&
    myApproval?.decision === "pending";

  const handleApprove = async () => {
    if (!base || !expense || !currentRound || !canDecide || submittingRef.current) {
      return;
    }
    submittingRef.current = true;
    setActionError(null);
    setSubmitting(true);
    const queue = () =>
      queueExpenseDecision({
        businessId: activeMembership.businessId,
        expenseId: expense.id,
        approvalRoundId: currentRound.id,
        expenseRevisionNumber: expense.revisionNumber,
        decision: "approve",
        comment: null,
        referenceNumber: expense.referenceNumber,
        amount: expense.amount,
        currency: expense.currency,
      });
    try {
      if (!connectivity.get().online) {
        queue();
        return;
      }
      const raw = await authorizedRequest(
        `${base}/expenses/${encodeURIComponent(expense.id)}/approve`,
        {
          method: "POST",
          body: {
            approvalRoundId: currentRound.id,
            expenseRevisionNumber: expense.revisionNumber,
          },
        },
      );
      const result = parseApprovalDecisionResponse(raw);
      // Remaining approvals come from the server's history after the decision,
      // never from local arithmetic (which is wrong for idempotent replays).
      let approvedCount = "";
      let totalCount = "";
      try {
        const fresh = findCurrentRevisionRound(
          parseApprovalRoundsResponse(
            await authorizedRequest(
              `${base}/expenses/${encodeURIComponent(expense.id)}/approvals`,
            ),
          ),
          expense.revisionNumber,
        );
        if (fresh) {
          const freshCounts = countRoundApprovals(fresh);
          approvedCount = String(freshCounts.approvedCount);
          totalCount = String(freshCounts.totalCount);
        }
      } catch {
        // The decision itself succeeded; the confirmation screen then shows
        // a generic "waiting for the other founders" message.
      }

      router.replace({
        pathname: "/approvals/confirm",
        params: {
          referenceNumber: expense.referenceNumber,
          amount: expense.amount,
          currency: expense.currency,
          expenseStatus: result.expenseStatus,
          roundStatus: result.approvalRoundStatus ?? "",
          idempotent: result.idempotent ? "1" : "",
          approvedCount,
          totalCount,
        },
      });
    } catch (error) {
      if (error instanceof ApiClientError && error.isConnectivityError) {
        // Safe to queue: the backend treats an identical repeated approval as
        // the same decision, so a request that did arrive is not doubled.
        queue();
        return;
      }
      setActionError(describeDecisionError(error));
      setReloadToken((n) => n + 1);
    } finally {
      submittingRef.current = false;
      setSubmitting(false);
    }
  };

  return (
    <ScreenContainer>
      <BrandHeader onBack={goBack} />

      <Text style={styles.screenTitle}>Approval Request Details</Text>

      {expenseRes.state.status === "loading" ? (
        <LoadingState message="Loading request details..." />
      ) : expenseRes.state.status === "forbidden" ? (
        <EmptyState
          icon="lock-closed-outline"
          title="Access Restricted"
          description={expenseRes.state.message}
        />
      ) : expenseRes.state.status === "error" ? (
        <ErrorState
          message={expenseRes.state.message}
          onRetry={() => setReloadToken((n) => n + 1)}
        />
      ) : expense ? (
        <>
          {/* Summary Card */}
          <Card style={styles.summaryCard}>
            <View style={styles.summaryRow}>
              <View style={styles.summaryIconBox}>
                <Ionicons
                  name="document-text-outline"
                  size={24}
                  color={colors.brandPrimary}
                />
              </View>
              <View style={styles.summaryBody}>
                <Text style={styles.summaryType}>
                  Expense Request · {expense.referenceNumber}
                </Text>
                <Text style={styles.summaryAmount}>
                  {formatMoney(expense.amount, expense.currency)}
                </Text>
                <Badge
                  label={humanizeEnum(expense.status)}
                  tone={STATUS_TONE[expense.status] ?? "neutral"}
                />
              </View>
            </View>
          </Card>

          {/* Details Card */}
          <Card>
            <Text style={styles.sectionTitle}>Details</Text>
            <DetailRow label="Description" value={expense.description || "—"} />
            <DetailRow
              label="Category"
              value={
                (expense.categoryId &&
                  categoryNameById.get(expense.categoryId)) ||
                "—"
              }
            />
            <DetailRow label="Date" value={formatDate(expense.expenseDate)} />
            <DetailRow
              label="Submitted by"
              value={
                expense.createdByUserId
                  ? founderDisplayName(
                      expense.createdByUserId,
                      currentRound,
                      memberNameById,
                      account.user.id,
                    )
                  : "—"
              }
            />
            <DetailRow
              label="How it is paid"
              value={funding ? FUNDING_LABELS[funding].label : "Not chosen yet"}
            />
            {funding ? <Text style={styles.sectionHint}>{FUNDING_LABELS[funding].hint}</Text> : null}
            <DetailRow
              label="Revision"
              value={`Revision ${expense.revisionNumber}`}
            />
          </Card>

          {paymentExpense && (expense.status === "approved" || expense.status === "posted") ? (
            <Card>
              <Text style={styles.sectionTitle}>Payment</Text>
              <PaymentSection
                businessId={businessId}
                expense={paymentExpense}
                isPartner={isPartner}
                userId={account.user.id}
                reloadToken={reloadToken}
              />
            </Card>
          ) : null}

          {/* Receipt Section */}
          <Card variant="outlined">
            <Text style={styles.sectionTitle}>Receipt</Text>
            {businessId ? (
              <ReceiptGallery
                businessId={businessId}
                expenseId={expense.id}
                referenceNumber={expense.referenceNumber}
                status={expense.status}
                userId={account.user.id}
                reloadToken={reloadToken}
              />
            ) : null}
          </Card>

          {/* Approval Info Card */}
          <Card>
            <View style={styles.rowBetween}>
              <Text style={styles.sectionTitle}>Approval Info</Text>
              {isPartner ? (
                <Pressable
                  onPress={() =>
                    router.push({
                      pathname: "/approvals/history",
                      params: { expenseId: expense.id },
                    })
                  }
                  accessibilityRole="button"
                  hitSlop={8}
                >
                  <Text style={styles.linkText}>View History →</Text>
                </Pressable>
              ) : null}
            </View>

            {!isPartner ? (
              <Text style={styles.mutedText}>
                Detailed founder approval rounds are visible to founding
                partners only.
              </Text>
            ) : roundsRes.state.status === "loading" ? (
              <LoadingState compact message="Loading approval progress..." />
            ) : roundsRes.state.status === "error" ? (
              <ErrorState
                message={roundsRes.state.message}
                onRetry={() => setReloadToken((n) => n + 1)}
              />
            ) : (
              <>
                <DetailRow label="Requires" value="3 Approvals" />
                <DetailRow
                  label="Current Status"
                  value={
                    currentRound
                      ? `${counts.approvedCount} / ${counts.totalCount} Approved`
                      : humanizeEnum(expense.status)
                  }
                />

                {currentRound ? (
                  <View style={styles.founderList}>
                    {currentRound.approvals.map((a) => (
                      <View key={a.id} style={styles.founderRow}>
                        <Text style={styles.founderName} numberOfLines={1}>
                          {founderDisplayName(
                            a.founderUserId,
                            currentRound,
                            memberNameById,
                            account.user.id,
                          )}
                        </Text>
                        <Badge
                          label={humanizeEnum(a.decision)}
                          tone={DECISION_TONE[a.decision] ?? "neutral"}
                        />
                      </View>
                    ))}
                  </View>
                ) : null}
              </>
            )}
          </Card>

          {actionError ? <Notice tone="error" message={actionError} /> : null}

          {queuedDecision ? (
            <Notice
              tone="warning"
              title={
                queuedDecision.operation.decision === "approve"
                  ? "Your approval is not sent yet"
                  : "Your rejection is not sent yet"
              }
              message={
                queuedDecision.status === "failed" || queuedDecision.status === "conflict"
                  ? (queuedDecision.message ?? "It couldn't be sent. Open Sync to review it.")
                  : "It is saved on this phone and will be sent automatically when you're back online. It doesn't count until AKA LOZI receives it."
              }
            />
          ) : isPartner && expense.status === "pending_approval" && !canDecide ? (
            <Notice
              tone="info"
              message={
                myApproval?.decision === "approved"
                  ? "You approved this expense. Waiting for the other founders."
                  : myApproval?.decision === "rejected"
                    ? "You rejected this expense."
                    : "This expense isn't waiting for your decision."
              }
            />
          ) : null}

          {canDecide && currentRound ? (
            <View style={styles.actionsBlock}>
              <Button
                label="Approve"
                onPress={() => void handleApprove()}
                variant="primary"
                loading={submitting}
                disabled={submitting}
              />
              <Button
                label="Reject"
                onPress={() =>
                  router.push({
                    pathname: "/approvals/reject",
                    params: {
                      expenseId: expense.id,
                      approvalRoundId: currentRound.id,
                      revisionNumber: String(expense.revisionNumber),
                      referenceNumber: expense.referenceNumber,
                      amount: expense.amount,
                      currency: expense.currency,
                    },
                  })
                }
                variant="outline"
                disabled={submitting}
              />
            </View>
          ) : null}
        </>
      ) : null}
    </ScreenContainer>
  );
}

function DetailRow({ label, value }: { label: string; value: string }) {
  return (
    <View style={styles.detailRow}>
      <Text style={styles.detailLabel}>{label}</Text>
      <Text style={styles.detailValue}>{value}</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  pressed: {
    opacity: 0.78,
  },
  screenTitle: {
    ...typography.h1,
    color: colors.textPrimary,
  },
  summaryCard: {
    backgroundColor: colors.surfaceSage,
  },
  summaryRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: spacing.md,
  },
  summaryIconBox: {
    width: 52,
    height: 52,
    borderRadius: radius.md,
    backgroundColor: colors.brandPrimarySoft,
    alignItems: "center",
    justifyContent: "center",
  },
  summaryBody: {
    flex: 1,
    gap: 4,
  },
  summaryType: {
    ...typography.caption,
    color: colors.textSecondary,
    fontWeight: "600",
  },
  summaryAmount: {
    ...typography.h1,
    color: colors.textPrimary,
  },
  sectionTitle: {
    ...typography.h3,
    color: colors.textPrimary,
  },
  sectionHint: {
    ...typography.caption,
    color: colors.textMuted,
  },
  rowBetween: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
  },
  linkText: {
    ...typography.caption,
    fontWeight: "600",
    color: colors.brandPrimary,
  },
  detailRow: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "flex-start",
    gap: spacing.md,
    paddingVertical: 4,
  },
  detailLabel: {
    ...typography.body,
    color: colors.textSecondary,
  },
  detailValue: {
    ...typography.bodyMedium,
    color: colors.textPrimary,
    flex: 1,
    textAlign: "right",
  },
  founderList: {
    gap: spacing.sm,
    marginTop: spacing.xs,
    paddingTop: spacing.sm,
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: colors.border,
  },
  founderRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: spacing.sm,
  },
  founderName: {
    ...typography.bodyMedium,
    color: colors.textPrimary,
    flex: 1,
  },
  mutedText: {
    ...typography.caption,
    color: colors.textSecondary,
  },
  actionsBlock: {
    gap: spacing.md,
    marginTop: spacing.xs,
  },
});
