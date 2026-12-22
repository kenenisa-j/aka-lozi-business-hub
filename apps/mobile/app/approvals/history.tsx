import { useState } from "react";
import { StyleSheet, Text, View } from "react-native";
import { useLocalSearchParams } from "expo-router";
import { Ionicons } from "@expo/vector-icons";
import {
  Badge,
  EmptyState,
  ErrorState,
  LoadingState,
  ScreenContainer,
  BrandHeader,
} from "@/components/ui";
import { useSafeBack } from "@/hooks/use-safe-back";
import { useAuth, useSignedInAccount } from "@/features/auth/AuthProvider";
import {
  countRoundApprovals,
  founderDisplayName,
  parseApprovalRoundsResponse,
  parseBusinessMembersEnvelope,
  type ApprovalRecord,
} from "@/features/approvals/parsers";
import { useBusinessResource } from "@/features/dashboard/use-business-resource";
import { formatDateTime } from "@/lib/format";
import { colors, radius, spacing, typography } from "@/theme";

/**
 * Section 4 · Page 19 — Approval History.
 * GET expenses/{id}/approvals (partners only): every round, newest revision
 * first, with each founder's real decision, timestamp and comment.
 */
export default function ApprovalHistoryScreen() {
  const goBack = useSafeBack("/(tabs)/approvals");
  const { expenseId } = useLocalSearchParams<{ expenseId?: string }>();
  const account = useSignedInAccount();
  const { activeMembership } = useAuth();
  const [reloadToken, setReloadToken] = useState(0);

  const businessId = activeMembership?.businessId ?? null;
  const isPartner = activeMembership?.role === "partner";

  const roundsRes = useBusinessResource(
    businessId && expenseId && isPartner
      ? `/api/v1/businesses/${encodeURIComponent(businessId)}/expenses/${encodeURIComponent(expenseId)}/approvals`
      : null,
    parseApprovalRoundsResponse,
    reloadToken,
  );
  const membersRes = useBusinessResource(
    businessId ? `/api/businesses/${encodeURIComponent(businessId)}` : null,
    parseBusinessMembersEnvelope,
    reloadToken,
  );

  if (!account || !activeMembership || !expenseId) {
    return null;
  }

  const memberNameById = new Map<string, string>(
    membersRes.state.status === "ready"
      ? membersRes.state.data.map((m) => [m.userId, m.fullName])
      : [],
  );

  return (
    <ScreenContainer>
      <BrandHeader onBack={goBack} />

      <Text style={styles.title}>Approval History</Text>

      {!isPartner ? (
        <EmptyState
          icon="lock-closed-outline"
          title="Partner Access Required"
          description="Approval history is restricted to founding partners."
        />
      ) : roundsRes.state.status === "loading" ? (
        <LoadingState message="Loading approval history..." />
      ) : roundsRes.state.status === "forbidden" ? (
        <EmptyState
          icon="lock-closed-outline"
          title="Access Restricted"
          description={roundsRes.state.message}
        />
      ) : roundsRes.state.status === "error" ? (
        <ErrorState
          message={roundsRes.state.message}
          onRetry={() => setReloadToken((n) => n + 1)}
        />
      ) : roundsRes.state.data.length === 0 ? (
        <EmptyState
          icon="time-outline"
          title="No Approval Rounds Yet"
          description="This expense has not been submitted for founder approval yet."
        />
      ) : (
        <View style={styles.roundsBlock}>
          {roundsRes.state.data.map((round) => {
            const counts = countRoundApprovals(round);
            return (
              <View key={round.id} style={styles.roundCard}>
                <View style={styles.roundHeader}>
                  <Text style={styles.roundTitle}>
                    Revision {round.revisionNumber}
                  </Text>
                  <Badge
                    label={
                      round.status === "approved"
                        ? "Approved"
                        : round.status === "rejected"
                          ? "Rejected"
                          : round.status === "superseded"
                            ? "Superseded"
                            : "Pending"
                    }
                    tone={
                      round.status === "approved"
                        ? "success"
                        : round.status === "rejected"
                          ? "danger"
                          : round.status === "superseded"
                            ? "neutral"
                            : "warning"
                    }
                  />
                </View>

                {round.submittedByUserId ? (
                  <Text style={styles.submittedText}>
                    Submitted by{" "}
                    {founderDisplayName(
                      round.submittedByUserId,
                      round,
                      memberNameById,
                      account.user.id,
                    )}
                    {round.submittedAt ? ` · ${formatDateTime(round.submittedAt)}` : ""}
                  </Text>
                ) : null}

                <View style={styles.timeline}>
                  {round.approvals.map((item, idx) => (
                    <TimelineRow
                      key={item.id}
                      item={item}
                      founderName={founderDisplayName(
                        item.founderUserId,
                        round,
                        memberNameById,
                        account.user.id,
                      )}
                      submittedAt={round.submittedAt}
                      isLast={idx === round.approvals.length - 1}
                    />
                  ))}
                </View>

                <View style={styles.infoBanner}>
                  <Ionicons
                    name="information-circle"
                    size={20}
                    color={colors.brandPrimary}
                  />
                  <Text style={styles.infoBannerText}>
                    {round.status === "approved"
                      ? "All 3 founder approvals recorded for this revision."
                      : round.status === "rejected"
                        ? "This revision was rejected and blocked."
                        : round.status === "superseded"
                          ? "This revision was superseded after an expense edit."
                          : `This expense is still waiting for ${counts.pendingCount} more ${
                              counts.pendingCount === 1 ? "approval" : "approvals"
                            }.`}
                  </Text>
                </View>
              </View>
            );
          })}
        </View>
      )}
    </ScreenContainer>
  );
}

function TimelineRow({
  item,
  founderName,
  submittedAt,
  isLast,
}: {
  item: ApprovalRecord;
  founderName: string;
  submittedAt: string | null;
  isLast: boolean;
}) {
  const isApproved = item.decision === "approved";
  const isRejected = item.decision === "rejected";
  const label = isApproved
    ? `Approved by\n${founderName}`
    : isRejected
      ? `Rejected by\n${founderName}`
      : item.decision === "superseded"
        ? `Superseded\n${founderName}`
        : `Pending Approval\n${founderName}`;

  const timestampText = item.decidedAt
    ? formatDateTime(item.decidedAt)
    : submittedAt
      ? `Submitted ${formatDateTime(submittedAt)}`
      : "Awaiting decision";

  return (
    <View style={styles.timelineRow}>
      <View style={styles.railCol}>
        <View
          style={[
            styles.dot,
            isApproved
              ? styles.dotApproved
              : isRejected
                ? styles.dotRejected
                : styles.dotPending,
          ]}
        >
          <Ionicons
            name={
              isApproved
                ? "checkmark"
                : isRejected
                  ? "close"
                  : "time-outline"
            }
            size={14}
            color={
              isApproved || isRejected ? colors.textOnBrand : colors.warning
            }
          />
        </View>
        {!isLast ? <View style={styles.railLine} /> : null}
      </View>

      <View style={styles.timelineBody}>
        <Text style={styles.timelineTitle}>{label}</Text>
        <Text style={styles.timelineTime}>{timestampText}</Text>
        {item.comment ? (
          <Text style={styles.commentText}>
            {isRejected ? "Reason" : "Comment"}: {item.comment}
          </Text>
        ) : null}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  submittedText: {
    ...typography.caption,
    color: colors.textSecondary,
  },
  pressed: {
    opacity: 0.78,
  },
  title: {
    ...typography.h1,
    color: colors.textPrimary,
  },
  roundsBlock: {
    gap: spacing.lg,
  },
  roundCard: {
    backgroundColor: colors.surface,
    borderRadius: radius.lg,
    borderWidth: 1,
    borderColor: colors.border,
    padding: spacing.lg,
    gap: spacing.md,
  },
  roundHeader: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
  },
  roundTitle: {
    ...typography.h3,
    color: colors.textPrimary,
  },
  timeline: {
    gap: 0,
  },
  timelineRow: {
    flexDirection: "row",
    gap: spacing.md,
    minHeight: 68,
  },
  railCol: {
    alignItems: "center",
    width: 28,
  },
  dot: {
    width: 28,
    height: 28,
    borderRadius: 14,
    alignItems: "center",
    justifyContent: "center",
  },
  dotApproved: {
    backgroundColor: colors.brandPrimary,
  },
  dotRejected: {
    backgroundColor: colors.danger,
  },
  dotPending: {
    backgroundColor: colors.warningSoft,
  },
  railLine: {
    flex: 1,
    width: 2,
    backgroundColor: colors.border,
    marginVertical: 4,
  },
  timelineBody: {
    flex: 1,
    paddingBottom: spacing.md,
    gap: 3,
  },
  timelineTitle: {
    ...typography.bodyMedium,
    fontWeight: "600",
    color: colors.textPrimary,
  },
  timelineTime: {
    ...typography.caption,
    color: colors.textMuted,
  },
  commentText: {
    ...typography.caption,
    color: colors.danger,
    marginTop: 2,
  },
  infoBanner: {
    backgroundColor: colors.brandPrimarySoft,
    borderRadius: radius.md,
    padding: spacing.md,
    flexDirection: "row",
    alignItems: "center",
    gap: spacing.sm,
  },
  infoBannerText: {
    ...typography.caption,
    color: colors.textPrimary,
    flex: 1,
  },
});
