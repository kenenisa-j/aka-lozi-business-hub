import { useState } from "react";
import { Pressable, StyleSheet, Text, View } from "react-native";
import { useLocalSearchParams, useRouter } from "expo-router";
import { Ionicons } from "@expo/vector-icons";
import {
  Badge,
  Card,
  EmptyState,
  ErrorState,
  LoadingState,
  Notice,
  ScreenContainer,
  type BadgeTone,
  BrandHeader,
} from "@/components/ui";
import { parseBusinessMembersEnvelope } from "@/features/approvals/parsers";
import { useSafeBack } from "@/hooks/use-safe-back";
import { useAuth, useSignedInAccount } from "@/features/auth/AuthProvider";
import { useBusinessResource } from "@/features/dashboard/use-business-resource";
import {
  parseFinancialAccountsList,
  parseFounderTransactionDetail,
} from "@/features/finance/parsers";
import { formatDate, formatMoney, humanizeEnum } from "@/lib/format";
import { colors, radius, spacing, typography } from "@/theme";

const STATUS_TONE: Record<string, BadgeTone> = {
  posted: "success",
  pending_approval: "warning",
  rejected: "danger",
  reversed: "neutral",
};

export default function FinancialTransactionDetailsScreen() {
  const router = useRouter();
  const goBack = useSafeBack("/(tabs)/finance");
  const { transactionId } = useLocalSearchParams<{ transactionId?: string }>();
  const account = useSignedInAccount();
  const { activeMembership } = useAuth();
  const [reloadToken, setReloadToken] = useState(0);

  const businessId = activeMembership?.businessId ?? null;
  const base = businessId
    ? `/api/v1/businesses/${encodeURIComponent(businessId)}`
    : null;

  const detailRes = useBusinessResource(
    base && transactionId
      ? `${base}/founder-finance-transactions/${encodeURIComponent(transactionId)}`
      : null,
    parseFounderTransactionDetail,
    reloadToken,
  );
  const accountsRes = useBusinessResource(
    base ? `${base}/financial-accounts` : null,
    parseFinancialAccountsList,
    reloadToken,
  );
  const membersRes = useBusinessResource(
    businessId ? `/api/businesses/${encodeURIComponent(businessId)}` : null,
    parseBusinessMembersEnvelope,
    reloadToken,
  );

  if (!account || !activeMembership || !transactionId) {
    return null;
  }

  const memberNameById = new Map<string, string>(
    membersRes.state.status === "ready"
      ? membersRes.state.data.map((m) => [m.userId, m.fullName])
      : [],
  );
  const accountNameById = new Map<string, string>(
    accountsRes.state.status === "ready"
      ? accountsRes.state.data.map((a) => [a.id, a.name])
      : [],
  );

  const detail =
    detailRes.state.status === "ready" ? detailRes.state.data : null;
  const tx = detail?.transaction ?? null;

  return (
    <ScreenContainer>
      <BrandHeader onBack={goBack} />

      <Text style={styles.title}>Transaction Details</Text>

      {detailRes.state.status === "loading" ? (
        <LoadingState message="Loading transaction details..." />
      ) : detailRes.state.status === "forbidden" ? (
        <EmptyState
          icon="lock-closed-outline"
          title="Access Restricted"
          description={detailRes.state.message}
        />
      ) : detailRes.state.status === "error" ? (
        <ErrorState
          message={detailRes.state.message}
          onRetry={() => setReloadToken((n) => n + 1)}
        />
      ) : tx && detail ? (
        <>
          <Card style={styles.summaryCard}>
            <View style={styles.summaryTop}>
              <Text style={styles.txType}>
                {humanizeEnum(tx.transactionType)}
              </Text>
              <Badge
                label={humanizeEnum(tx.status)}
                tone={STATUS_TONE[tx.status] ?? "neutral"}
              />
            </View>
            <Text style={styles.amount}>
              {formatMoney(tx.amount, tx.currency)}
            </Text>
            <Text style={styles.description}>{tx.description || "—"}</Text>
          </Card>

          {tx.status === "reversed" ? (
            <Notice
              tone="warning"
              message="This transaction was reversed by a compensating unanimous-approval reversal entry. Original posted history remains preserved."
            />
          ) : tx.transactionType === "reversal" && tx.relatedTransactionId ? (
            <Pressable
              onPress={() =>
                router.push({
                  pathname: "/finance/transaction/[transactionId]",
                  params: { transactionId: tx.relatedTransactionId! },
                })
              }
              accessibilityRole="button"
              style={({ pressed }) => [
                styles.reversalBanner,
                pressed && styles.pressed,
              ]}
            >
              <Ionicons
                name="return-up-back-outline"
                size={18}
                color={colors.brandPrimary}
              />
              <Text style={styles.reversalText}>
                Reversal of original transaction · Tap to view original →
              </Text>
            </Pressable>
          ) : null}

          <Card>
            <Text style={styles.sectionTitle}>Details</Text>
            <DetailRow label="Currency" value={tx.currency} />
            <DetailRow label="Date" value={formatDate(tx.transactionDate)} />
            <DetailRow
              label="Account"
              value={
                (tx.financialAccountId &&
                  accountNameById.get(tx.financialAccountId)) ||
                "—"
              }
            />
            <DetailRow
              label="Founder"
              value={
                (tx.founderUserId && memberNameById.get(tx.founderUserId)) ||
                "—"
              }
            />
            <DetailRow label="Counterparty" value={tx.counterparty ?? "—"} />
            <DetailRow
              label="Payment Method"
              value={tx.paymentMethod ? humanizeEnum(tx.paymentMethod) : "—"}
            />
            <DetailRow
              label="Reference"
              value={tx.externalReference ?? "—"}
            />
            {tx.notes ? <DetailRow label="Notes" value={tx.notes} /> : null}
          </Card>

          <Card>
            <Text style={styles.sectionTitle}>Audit & Ledger</Text>
            <DetailRow
              label="Created By"
              value={
                (tx.createdByUserId &&
                  memberNameById.get(tx.createdByUserId)) ||
                "—"
              }
            />
            <DetailRow label="Created At" value={formatDate(tx.createdAt)} />
            <DetailRow label="Posted At" value={formatDate(tx.postedAt)} />
            <DetailRow
              label="Journal Entry ID"
              value={tx.resultJournalEntryId ?? "Unposted"}
            />
          </Card>

          <Card>
            <Text style={styles.sectionTitle}>Founder Approvals</Text>
            {detail.approvals.length === 0 ? (
              <Text style={styles.mutedText}>No approval records found.</Text>
            ) : (
              detail.approvals.map((a) => (
                <View key={a.id} style={styles.approvalRow}>
                  <View style={styles.approvalText}>
                    <Text style={styles.approvalName}>
                      {memberNameById.get(a.founderUserId) ?? "Founding Partner"}
                    </Text>
                    <Text style={styles.approvalMeta}>
                      {a.decidedAt ? formatDate(a.decidedAt) : "Awaiting decision"}
                      {a.comment ? ` · ${a.comment}` : ""}
                    </Text>
                  </View>
                  <Badge
                    label={humanizeEnum(a.decision)}
                    tone={
                      a.decision === "approved"
                        ? "success"
                        : a.decision === "rejected"
                          ? "danger"
                          : "warning"
                    }
                  />
                </View>
              ))
            )}
          </Card>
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
  title: {
    ...typography.h1,
    color: colors.textPrimary,
  },
  summaryCard: {
    backgroundColor: colors.surfaceSage,
    gap: spacing.xs,
  },
  summaryTop: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
  },
  txType: {
    ...typography.caption,
    fontWeight: "600",
    color: colors.textSecondary,
  },
  amount: {
    ...typography.display,
    fontSize: 26,
    color: colors.textPrimary,
  },
  description: {
    ...typography.body,
    color: colors.textSecondary,
  },
  reversalBanner: {
    backgroundColor: colors.brandPrimarySoft,
    borderRadius: radius.md,
    padding: spacing.md,
    flexDirection: "row",
    alignItems: "center",
    gap: spacing.sm,
  },
  reversalText: {
    ...typography.caption,
    fontWeight: "600",
    color: colors.brandPrimary,
    flex: 1,
  },
  sectionTitle: {
    ...typography.h3,
    color: colors.textPrimary,
  },
  detailRow: {
    flexDirection: "row",
    justifyContent: "space-between",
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
  approvalRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: spacing.sm,
    paddingVertical: 4,
  },
  approvalText: {
    flex: 1,
    gap: 2,
  },
  approvalName: {
    ...typography.bodyMedium,
    color: colors.textPrimary,
  },
  approvalMeta: {
    ...typography.caption,
    color: colors.textMuted,
  },
  mutedText: {
    ...typography.caption,
    color: colors.textSecondary,
  },
});
