import { useState } from "react";
import { Pressable, StyleSheet, Text, View } from "react-native";
import { useLocalSearchParams, useRouter } from "expo-router";
import {
  Badge,
  Card,
  EmptyState,
  ErrorState,
  LoadingState,
  Notice,
  ScreenContainer,
  BrandHeader,
} from "@/components/ui";
import { useSafeBack } from "@/hooks/use-safe-back";
import { useAuth, useSignedInAccount } from "@/features/auth/AuthProvider";
import { useBusinessResource } from "@/features/dashboard/use-business-resource";
import {
  parseFinancialAccountDetail,
  parseFounderTransactionsList,
} from "@/features/finance/parsers";
import { formatDate, formatMoney, humanizeEnum } from "@/lib/format";
import { colors, radius, spacing, typography } from "@/theme";

export default function AccountDetailsScreen() {
  const router = useRouter();
  const goBack = useSafeBack("/(tabs)/finance");
  const { accountId } = useLocalSearchParams<{ accountId?: string }>();
  const account = useSignedInAccount();
  const { activeMembership } = useAuth();
  const [reloadToken, setReloadToken] = useState(0);

  const businessId = activeMembership?.businessId ?? null;
  const base = businessId
    ? `/api/v1/businesses/${encodeURIComponent(businessId)}`
    : null;

  const accountRes = useBusinessResource(
    base && accountId
      ? `${base}/financial-accounts/${encodeURIComponent(accountId)}`
      : null,
    parseFinancialAccountDetail,
    reloadToken,
  );
  const txsRes = useBusinessResource(
    base ? `${base}/founder-finance-transactions?limit=100` : null,
    parseFounderTransactionsList,
    reloadToken,
  );

  if (!account || !activeMembership || !accountId) {
    return null;
  }

  const acc = accountRes.state.status === "ready" ? accountRes.state.data : null;
  const linkedTxs =
    txsRes.state.status === "ready"
      ? txsRes.state.data.filter((t) => t.financialAccountId === accountId)
      : [];

  return (
    <ScreenContainer>
      <BrandHeader onBack={goBack} />

      <Text style={styles.title}>Account Details</Text>

      {accountRes.state.status === "loading" ? (
        <LoadingState message="Loading account details..." />
      ) : accountRes.state.status === "forbidden" ? (
        <EmptyState
          icon="lock-closed-outline"
          title="Access Restricted"
          description={accountRes.state.message}
        />
      ) : accountRes.state.status === "error" ? (
        <ErrorState
          message={accountRes.state.message}
          onRetry={() => setReloadToken((n) => n + 1)}
        />
      ) : acc ? (
        <>
          <View style={styles.heroCard}>
            <View style={styles.heroHeader}>
              <Text style={styles.heroName}>{acc.name}</Text>
              <Badge
                label={acc.isActive ? "Active" : "Inactive"}
                tone={acc.isActive ? "success" : "neutral"}
              />
            </View>
            <Text style={styles.heroMeta}>
              {humanizeEnum(acc.accountType)} · {acc.currency}
            </Text>
            <Text style={styles.heroSubLabel}>Opening Balance</Text>
            <Text style={styles.heroAmount}>
              {formatMoney(acc.openingBalance, acc.currency)}
            </Text>
          </View>

          <Card>
            <Text style={styles.sectionTitle}>Account Information</Text>
            <DetailRow label="Type" value={humanizeEnum(acc.accountType)} />
            <DetailRow label="Currency" value={acc.currency} />
            <DetailRow
              label="Status"
              value={acc.isActive ? "Active" : "Inactive"}
            />
            <DetailRow label="Created" value={formatDate(acc.createdAt)} />
          </Card>

          <Notice
            tone="info"
            message="The current balance of this account isn't shown yet. Below are the founder transactions (contributions, loans and repayments) that went through this account."
          />

          <View style={styles.sectionBlock}>
            <Text style={styles.sectionTitle}>
              Linked Founder Transactions ({linkedTxs.length})
            </Text>

            {txsRes.state.status === "loading" ? (
              <LoadingState compact message="Loading linked transactions..." />
            ) : txsRes.state.status === "error" ? (
              <ErrorState
                message={txsRes.state.message}
                onRetry={() => setReloadToken((n) => n + 1)}
              />
            ) : linkedTxs.length === 0 ? (
              <EmptyState
                icon="swap-horizontal-outline"
                title="No Linked Founder Transactions"
                description="No founder finance transactions reference this account."
              />
            ) : (
              <View style={styles.txList}>
                {linkedTxs.map((tx) => (
                  <Pressable
                    key={tx.id}
                    onPress={() =>
                      router.push({
                        pathname: "/finance/transaction/[transactionId]",
                        params: { transactionId: tx.id },
                      })
                    }
                    accessibilityRole="button"
                    style={({ pressed }) => [
                      styles.txRow,
                      pressed && styles.pressed,
                    ]}
                  >
                    <View style={styles.txBody}>
                      <Text style={styles.txTitle} numberOfLines={1}>
                        {tx.description || humanizeEnum(tx.transactionType)}
                      </Text>
                      <Text style={styles.txMeta}>
                        {tx.externalReference ? `${tx.externalReference} · ` : ""}
                        {formatDate(tx.transactionDate)}
                      </Text>
                    </View>
                    <View style={styles.txRight}>
                      <Text style={styles.txAmount}>
                        {formatMoney(tx.amount, tx.currency)}
                      </Text>
                      <Badge
                        label={humanizeEnum(tx.status)}
                        tone={tx.status === "posted" ? "success" : "neutral"}
                      />
                    </View>
                  </Pressable>
                ))}
              </View>
            )}
          </View>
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
  heroCard: {
    backgroundColor: colors.brandPrimary,
    borderRadius: radius.xl,
    padding: spacing.lg,
    gap: spacing.xs,
  },
  heroHeader: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: spacing.sm,
  },
  heroName: {
    ...typography.h2,
    color: colors.textOnBrand,
    flex: 1,
  },
  heroMeta: {
    ...typography.caption,
    color: colors.textOnBrandSoft,
  },
  heroSubLabel: {
    ...typography.caption,
    color: colors.textOnBrandMuted,
    marginTop: spacing.sm,
  },
  heroAmount: {
    ...typography.display,
    fontSize: 24,
    color: colors.textOnBrand,
  },
  sectionBlock: {
    gap: spacing.sm,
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
  },
  txList: {
    backgroundColor: colors.surface,
    borderRadius: radius.lg,
    borderWidth: 1,
    borderColor: colors.border,
    paddingHorizontal: spacing.md,
  },
  txRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: spacing.md,
    paddingVertical: spacing.md,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: colors.border,
  },
  txBody: {
    flex: 1,
    gap: 2,
  },
  txTitle: {
    ...typography.bodyMedium,
    color: colors.textPrimary,
  },
  txMeta: {
    ...typography.caption,
    color: colors.textMuted,
  },
  txRight: {
    alignItems: "flex-end",
    gap: 4,
  },
  txAmount: {
    ...typography.bodyMedium,
    fontWeight: "700",
    color: colors.textPrimary,
  },
});
