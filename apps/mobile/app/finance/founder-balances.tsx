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
import { buildSettlements, buildStatements } from "@/features/finance/settlements";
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

  const statements = useMemo(
    () => (balancesRes.state.status === "ready" ? buildStatements(balancesRes.state.data.founders, settlements) : []),
    [balancesRes.state, settlements],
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

          <View style={styles.list}>
            {statements.map((st) => {
              const f = balancesRes.state.status === "ready" ? balancesRes.state.data.founders.find((x) => x.founderUserId === st.founderUserId) : undefined;
              const currency = balancesCurrency;
              const isMe = st.founderUserId === account.user.id;
              const money = (cents: number) => formatMoney((cents / 100).toFixed(2), currency);
              const others = f
                ? ([
                    ["Capital contributions", f.capitalContributions],
                    ["Salary payable", f.salaryPayable],
                    ["Advances receivable", f.advancesReceivable],
                    ["Withdrawals", f.withdrawals],
                    ["Profit distributions", f.profitDistributions],
                  ] as const).filter(([, v]) => Number.parseFloat(v || "0") !== 0)
                : [];
              return (
                <Card key={st.founderUserId}>
                  <View style={styles.founderHeader}>
                    <Text style={styles.founderName}>{st.founderName}</Text>
                    {isMe ? <Badge label="You" tone="brand" /> : null}
                  </View>

                  {st.owedToThem.length > 0 ? (
                    <>
                      <Text style={styles.groupTitle}>{isMe ? "Owed to you" : `Owed to ${st.founderName}`}</Text>
                      {st.owedToThem.map((l) => (
                        <BalanceRow key={l.key} label={l.kind === "loan" ? "Loan, from the business" : `From ${l.otherName}`} value={money(l.cents)} />
                      ))}
                      <BalanceRow label="Total owed" value={money(st.owedToThemCents)} strong />
                    </>
                  ) : null}

                  {st.theyOwe.length > 0 ? (
                    <>
                      <Text style={styles.groupTitle}>{isMe ? "You owe" : `${st.founderName} owes`}</Text>
                      {st.theyOwe.map((l) => (
                        <BalanceRow key={l.key} label={`To ${l.otherName}`} value={money(l.cents)} />
                      ))}
                      <BalanceRow label="Total to pay" value={money(st.theyOweCents)} strong />
                    </>
                  ) : null}

                  {st.owedToThem.length === 0 && st.theyOwe.length === 0 ? (
                    <Text style={styles.settleHint}>Nothing owed either way.</Text>
                  ) : null}

                  {others.length > 0 ? (
                    <>
                      <Text style={styles.groupTitle}>Other</Text>
                      {others.map(([label, value]) => (
                        <BalanceRow key={label} label={label} value={formatMoney(value, currency)} />
                      ))}
                    </>
                  ) : null}
                </Card>
              );
            })}
          </View>
          <Text style={styles.settleHint}>
            When a founder pays for the business from their own pocket, the other founders owe them their share. The business pays it back to that founder.
          </Text>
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
    flex: 1,
    flexShrink: 1,
  },
  balanceValue: {
    ...typography.bodyMedium,
    color: colors.textPrimary,
    flexShrink: 0,
    marginLeft: spacing.md,
  },
  groupTitle: {
    ...typography.label,
    color: colors.textMuted,
    marginTop: spacing.md,
  },
  balanceValueStrong: {
    fontWeight: "700",
    color: colors.brandPrimary,
  },
});
