import { useCallback, useMemo, useState } from "react";
import { RefreshControl, StyleSheet, Text, View } from "react-native";
import { useFocusEffect } from "expo-router";
import {
  Badge,
  Card,
  EmptyState,
  ErrorState,
  LoadingState,
  ScreenContainer,
  BrandHeader,
} from "@/components/ui";
import { useSafeBack } from "@/hooks/use-safe-back";
import { useAuth, useSignedInAccount } from "@/features/auth/AuthProvider";
import { useBusinessResource } from "@/features/dashboard/use-business-resource";
import { parseDetailedFounderBalances } from "@/features/finance/parsers";
import { buildSettlements } from "@/features/finance/settlements";
import { formatMoney } from "@/lib/format";
import { colors, radius, shadows, spacing, typography } from "@/theme";

export default function FounderBalancesScreen() {
  const goBack = useSafeBack("/(tabs)/finance");
  const account = useSignedInAccount();
  const { activeMembership } = useAuth();
  const [reloadToken, setReloadToken] = useState(0);
  // Reload the user asked for by pulling; the spinner follows the real requests.
  const [pullToken, setPullToken] = useState<number | null>(null);

  const businessId = activeMembership?.businessId ?? null;
  const balancesRes = useBusinessResource(
    businessId
      ? `/api/v1/businesses/${encodeURIComponent(businessId)}/founder-balances`
      : null,
    parseDetailedFounderBalances,
    reloadToken,
  );

  useFocusEffect(
    useCallback(() => {
      setReloadToken((n) => n + 1);
    }, []),
  );

  const handleRefresh = useCallback(() => {
    const next = reloadToken + 1;
    setPullToken(next);
    setReloadToken(next);
  }, [reloadToken]);
  const pulling =
    pullToken === reloadToken && (balancesRes.isRefreshing);

  // Read once outside callbacks, where TypeScript's state narrowing still applies.
  const balancesCurrency =
    balancesRes.state.status === "ready" ? balancesRes.state.data.currency : "ETB";

  const settlements = useMemo(
    () => (balancesRes.state.status === "ready" ? buildSettlements(balancesRes.state.data.founders) : []),
    [balancesRes.state],
  );

  if (!account || !activeMembership) {
    return null;
  }

  return (
    <ScreenContainer
      refreshControl={
        <RefreshControl
          refreshing={pulling}
          onRefresh={handleRefresh}
          colors={[colors.brandPrimary]}
          tintColor={colors.brandPrimary}
        />
      }
    >
      <BrandHeader onBack={goBack} />

      <View style={styles.headingBlock}>
        <Text style={styles.title}>Founder Balances</Text>
        <Text style={styles.subtitle}>
          Posted ledger positions across all three founding partners
        </Text>
      </View>

      {balancesRes.state.status === "loading" ? (
        <LoadingState message="Loading founder balances..." />
      ) : balancesRes.state.status === "forbidden" ? (
        <EmptyState
          icon="lock-closed-outline"
          title="Access Restricted"
          description={balancesRes.state.message}
        />
      ) : balancesRes.state.status === "error" ? (
        <ErrorState
          message={balancesRes.state.message}
          onRetry={() => setReloadToken((n) => n + 1)}
        />
      ) : (
        <>
          <View style={styles.totalsBanner}>
            <View style={styles.totalCol}>
              <Text style={styles.totalLabel}>Total Owed to Founders</Text>
              <Text style={styles.totalValue}>
                {formatMoney(
                  balancesRes.state.data.totalFounderPayable,
                  balancesRes.state.data.currency,
                )}
              </Text>
            </View>
            <View style={styles.totalDivider} />
            <View style={styles.totalCol}>
              <Text style={styles.totalLabel}>Advances Receivable</Text>
              <Text style={styles.totalValue}>
                {formatMoney(
                  balancesRes.state.data.totalFounderReceivable,
                  balancesRes.state.data.currency,
                )}
              </Text>
            </View>
          </View>

          {settlements.length > 0 ? (
            <Card>
              <Text style={styles.founderName}>Who owes whom</Text>
              {settlements.map((line) => (
                <BalanceRow
                  key={line.key}
                  label={
                    line.kind === "share"
                      ? `${line.fromName}'s share → ${line.toName}`
                      : `Loan from ${line.toName}`
                  }
                  value={formatMoney((line.cents / 100).toFixed(2), balancesCurrency)}
                />
              ))}
              <Text style={styles.settleHint}>
                A founder&apos;s share is part of an expense another founder paid from their own pocket. The business pays it back to that founder.
              </Text>
            </Card>
          ) : null}

          <View style={styles.list}>
            {balancesRes.state.data.founders.map((f) => {
              const currency = balancesCurrency;
              const isMe = f.founderUserId === account.user.id;
              return (
                <Card key={f.founderUserId}>
                  <View style={styles.founderHeader}>
                    <Text style={styles.founderName}>
                      {f.founderName || "Founding Partner"}
                    </Text>
                    {isMe ? <Badge label="You" tone="brand" /> : null}
                  </View>

                  <BalanceRow
                    label="Capital Contributions"
                    value={formatMoney(f.capitalContributions, currency)}
                  />
                  <BalanceRow
                    label="Total Owed to Founder"
                    value={formatMoney(f.totalPayable, currency)}
                    strong
                  />
                  <BalanceRow
                    label="Founder Loans Payable"
                    value={formatMoney(f.founderLoansPayable, currency)}
                  />
                  <BalanceRow
                    label="Reimbursements Payable"
                    value={formatMoney(f.reimbursementPayable, currency)}
                  />
                  <BalanceRow
                    label="Salary Payable"
                    value={formatMoney(f.salaryPayable, currency)}
                  />
                  <BalanceRow
                    label="Advances Receivable"
                    value={formatMoney(f.advancesReceivable, currency)}
                  />
                  <BalanceRow
                    label="Withdrawals"
                    value={formatMoney(f.withdrawals, currency)}
                  />
                  <BalanceRow
                    label="Profit Distributions"
                    value={formatMoney(f.profitDistributions, currency)}
                  />
                </Card>
              );
            })}
          </View>
        </>
      )}
    </ScreenContainer>
  );
}

function BalanceRow({
  label,
  value,
  strong = false,
}: {
  label: string;
  value: string;
  strong?: boolean;
}) {
  return (
    <View style={styles.balanceRow}>
      <Text style={styles.balanceLabel}>{label}</Text>
      <Text style={[styles.balanceValue, strong && styles.balanceValueStrong]}>
        {value}
      </Text>
    </View>
  );
}

const styles = StyleSheet.create({
  settleHint: { ...typography.caption, color: colors.textMuted, marginTop: spacing.sm },
  pressed: {
    opacity: 0.78,
  },
  headingBlock: {
    gap: 2,
  },
  title: {
    ...typography.h1,
    color: colors.textPrimary,
  },
  subtitle: {
    ...typography.caption,
    color: colors.textSecondary,
  },
  totalsBanner: {
    backgroundColor: colors.brandPrimary,
    borderRadius: radius.xl,
    padding: spacing.lg,
    flexDirection: "row",
    alignItems: "center",
    gap: spacing.md,
    ...shadows.md,
  },
  totalCol: {
    flex: 1,
    gap: 4,
  },
  totalDivider: {
    width: 1,
    height: 40,
    backgroundColor: "rgba(255,255,255,0.2)",
  },
  totalLabel: {
    ...typography.caption,
    color: colors.textOnBrandSoft,
  },
  totalValue: {
    ...typography.h3,
    fontWeight: "700",
    color: colors.textOnBrand,
  },
  list: {
    gap: spacing.md,
  },
  founderHeader: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: spacing.sm,
  },
  founderName: {
    ...typography.h3,
    color: colors.textPrimary,
  },
  balanceRow: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
    paddingVertical: 3,
  },
  balanceLabel: {
    ...typography.caption,
    color: colors.textSecondary,
  },
  balanceValue: {
    ...typography.bodyMedium,
    color: colors.textPrimary,
  },
  balanceValueStrong: {
    fontWeight: "700",
    color: colors.brandPrimary,
  },
});
