import { useCallback, useState } from "react";
import { Pressable, RefreshControl, StyleSheet, Text, View } from "react-native";
import { useFocusEffect, useRouter } from "expo-router";
import { Ionicons } from "@expo/vector-icons";
import {
  Badge,
  Card,
  EmptyState,
  ErrorState,
  LoadingState,
  ScreenContainer,
  type BadgeTone,
  BrandHeader,
  HeaderIconButton,
} from "@/components/ui";
import { useAuth, useSignedInAccount } from "@/features/auth/AuthProvider";
import { useBusinessResource } from "@/features/dashboard/use-business-resource";
import {
  parseDetailedFounderBalances,
  parseFinancialAccountsList,
  parseFounderTransactionsList,
} from "@/features/finance/parsers";
import { formatDate, formatMoney, humanizeEnum } from "@/lib/format";
import { colors, radius, shadows, spacing, typography } from "@/theme";


const TX_STATUS_TONE: Record<string, BadgeTone> = {
  posted: "success",
  pending_approval: "warning",
  rejected: "danger",
  reversed: "neutral",
};

interface FinanceQuickAction {
  label: string;
  route:
    | "/finance/accounts"
    | "/finance/founder-balances"
    | "/finance/founder-transactions"
    | "/finance/contributions";
  icon: keyof typeof Ionicons.glyphMap;
}

const FINANCE_ACTIONS: readonly FinanceQuickAction[] = [
  {
    label: "Accounts",
    route: "/finance/accounts",
    icon: "business-outline",
  },
  {
    label: "Balances",
    route: "/finance/founder-balances",
    icon: "people-outline",
  },
  {
    label: "Transactions",
    route: "/finance/founder-transactions",
    icon: "swap-horizontal-outline",
  },
  {
    label: "Contributions",
    route: "/finance/contributions",
    icon: "cash-outline",
  },
];

export default function FinanceOverviewScreen() {
  const router = useRouter();
  const account = useSignedInAccount();
  const { activeMembership } = useAuth();
  const [reloadToken, setReloadToken] = useState(0);
  // Reload the user asked for by pulling; the spinner follows the real requests.
  const [pullToken, setPullToken] = useState<number | null>(null);

  const businessId = activeMembership?.businessId ?? null;
  const base = businessId
    ? `/api/v1/businesses/${encodeURIComponent(businessId)}`
    : null;

  const accountsRes = useBusinessResource(
    base ? `${base}/financial-accounts` : null,
    parseFinancialAccountsList,
    reloadToken,
  );
  const balancesRes = useBusinessResource(
    base ? `${base}/founder-balances` : null,
    parseDetailedFounderBalances,
    reloadToken,
  );
  const txsRes = useBusinessResource(
    base ? `${base}/founder-finance-transactions?limit=10` : null,
    parseFounderTransactionsList,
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
    pullToken === reloadToken && (accountsRes.isRefreshing || balancesRes.isRefreshing || txsRes.isRefreshing);

  if (!account || !activeMembership) {
    return null;
  }

  const allForbidden =
    accountsRes.state.status === "forbidden" &&
    balancesRes.state.status === "forbidden" &&
    txsRes.state.status === "forbidden";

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
      {/* Header matching Section 5 Page 20 style */}
      <BrandHeader
        right={
          <>
            <HeaderIconButton
              icon="notifications-outline"
              label="Approvals"
              onPress={() => router.push("/(tabs)/approvals")}
            />
            <HeaderIconButton
              icon="person-circle-outline"
              label="Profile and settings"
              onPress={() => router.push("/profile")}
            />
          </>
        }
      />

      <View style={styles.headingBlock}>
        <Text style={styles.title}>Finance</Text>
        <Text style={styles.subtitle}>
          Accounts, founder balances, and financial activity
        </Text>
      </View>

      {allForbidden ? (
        <EmptyState
          icon="lock-closed-outline"
          title="Finance Access Restricted"
          description="Your role in this business does not include access to finance records."
        />
      ) : (
        <>
          {/* Dark Forest Green Hero Summary Card */}
          <Pressable
            onPress={() => router.push("/finance/founder-balances")}
            accessibilityRole="button"
            style={({ pressed }) => [styles.heroCard, pressed && styles.pressed]}
          >
            <View style={styles.heroTop}>
              <View style={styles.heroTextCol}>
                <Text style={styles.heroLabel}>Owed to Founders</Text>
                <Text style={styles.heroAmount}>
                  {balancesRes.state.status === "ready"
                    ? formatMoney(
                        balancesRes.state.data.totalFounderPayable,
                        balancesRes.state.data.currency,
                      )
                    : balancesRes.state.status === "loading"
                      ? "Loading..."
                      : balancesRes.state.status === "forbidden"
                        ? "Restricted"
                        : "Unavailable"}
                </Text>
                <Text style={styles.heroSub}>
                  {balancesRes.state.status === "ready"
                    ? `Advances receivable: ${formatMoney(
                        balancesRes.state.data.totalFounderReceivable,
                        balancesRes.state.data.currency,
                      )}`
                    : "From posted founder ledger entries"}
                </Text>
              </View>
              <View style={styles.heroIconBox}>
                <Ionicons
                  name="wallet-outline"
                  size={26}
                  color={colors.textOnBrand}
                />
              </View>
            </View>
          </Pressable>

          {/* 3-Card Summary Row */}
          <View style={styles.miniSummaryRow}>
            <Pressable
              onPress={() => router.push("/finance/accounts")}
              style={({ pressed }) => [
                styles.miniCard,
                pressed && styles.pressed,
              ]}
            >
              <Ionicons
                name="business-outline"
                size={18}
                color={colors.brandPrimary}
              />
              <Text style={styles.miniLabel}>Accounts</Text>
              <Text style={styles.miniValue}>
                {accountsRes.state.status === "ready"
                  ? `${accountsRes.state.data.filter((a) => a.isActive).length} active`
                  : "—"}
              </Text>
            </Pressable>

            <Pressable
              onPress={() => router.push("/finance/founder-balances")}
              style={({ pressed }) => [
                styles.miniCard,
                pressed && styles.pressed,
              ]}
            >
              <Ionicons name="people-outline" size={18} color={colors.accent} />
              <Text style={styles.miniLabel}>Founders</Text>
              <Text style={styles.miniValue}>
                {balancesRes.state.status === "ready"
                  ? `${balancesRes.state.data.founders.length} active`
                  : "—"}
              </Text>
            </Pressable>

            <Pressable
              onPress={() => router.push("/finance/founder-transactions")}
              style={({ pressed }) => [
                styles.miniCard,
                pressed && styles.pressed,
              ]}
            >
              <Ionicons
                name="swap-horizontal-outline"
                size={18}
                color={colors.brandPrimary}
              />
              <Text style={styles.miniLabel}>Activity</Text>
              <Text style={styles.miniValue}>
                {txsRes.state.status === "ready"
                  ? `${txsRes.state.data.length} recent`
                  : "—"}
              </Text>
            </Pressable>
          </View>

          {/* Quick Actions */}
          <View style={styles.sectionBlock}>
            <View style={styles.sectionHeader}>
              <Text style={styles.sectionTitle}>Quick Actions</Text>
              <Pressable
                onPress={() => router.push("/finance/founder-transactions")}
                hitSlop={8}
              >
                <Text style={styles.linkText}>See all →</Text>
              </Pressable>
            </View>

            <View style={styles.quickRow}>
              {FINANCE_ACTIONS.map((action) => (
                <Pressable
                  key={action.route}
                  onPress={() => router.push(action.route)}
                  accessibilityRole="button"
                  style={({ pressed }) => [
                    styles.quickTile,
                    pressed && styles.pressed,
                  ]}
                >
                  <View style={styles.quickIconBox}>
                    <Ionicons
                      name={action.icon}
                      size={20}
                      color={colors.brandPrimary}
                    />
                  </View>
                  <Text style={styles.quickLabel} numberOfLines={1}>
                    {action.label}
                  </Text>
                </Pressable>
              ))}
            </View>
          </View>

          {/* Recent Financial Activity */}
          <View style={styles.sectionBlock}>
            <View style={styles.sectionHeader}>
              <Text style={styles.sectionTitle}>Recent Activity</Text>
              <Pressable
                onPress={() => router.push("/finance/founder-transactions")}
                hitSlop={8}
              >
                <Text style={styles.linkText}>See all →</Text>
              </Pressable>
            </View>

            {txsRes.state.status === "loading" ? (
              <LoadingState compact message="Loading financial activity..." />
            ) : txsRes.state.status === "forbidden" ? (
              <Card variant="outlined">
                <Text style={styles.mutedText}>{txsRes.state.message}</Text>
              </Card>
            ) : txsRes.state.status === "error" ? (
              <ErrorState
                message={txsRes.state.message}
                onRetry={() => setReloadToken((n) => n + 1)}
              />
            ) : txsRes.state.data.length === 0 ? (
              <EmptyState
                icon="swap-horizontal-outline"
                title="No Financial Activity Yet"
                description="Founder finance transactions will appear here once recorded."
              />
            ) : (
              <View style={styles.txList}>
                {txsRes.state.data.slice(0, 5).map((tx) => (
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
                    <View style={styles.txIconCircle}>
                      <Ionicons
                        name={
                          tx.transactionType === "reversal"
                            ? "return-up-back-outline"
                            : "swap-vertical-outline"
                        }
                        size={18}
                        color={colors.textOnBrand}
                      />
                    </View>
                    <View style={styles.txBody}>
                      <Text style={styles.txTitle} numberOfLines={1}>
                        {tx.description || humanizeEnum(tx.transactionType)}
                      </Text>
                      <Text style={styles.txMeta} numberOfLines={1}>
                        {humanizeEnum(tx.transactionType)} ·{" "}
                        {formatDate(tx.transactionDate)}
                      </Text>
                    </View>
                    <View style={styles.txRight}>
                      <Text style={styles.txAmount}>
                        {formatMoney(tx.amount, tx.currency)}
                      </Text>
                      <Badge
                        label={humanizeEnum(tx.status)}
                        tone={TX_STATUS_TONE[tx.status] ?? "neutral"}
                      />
                    </View>
                  </Pressable>
                ))}
              </View>
            )}
          </View>
        </>
      )}
    </ScreenContainer>
  );
}

const styles = StyleSheet.create({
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
  heroCard: {
    backgroundColor: colors.brandPrimary,
    borderRadius: radius.xl,
    padding: spacing.lg,
    ...shadows.md,
  },
  heroTop: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: spacing.md,
  },
  heroTextCol: {
    flex: 1,
    gap: 4,
  },
  heroLabel: {
    ...typography.caption,
    color: colors.textOnBrandSoft,
  },
  heroAmount: {
    ...typography.display,
    fontSize: 26,
    color: colors.textOnBrand,
  },
  heroSub: {
    ...typography.caption,
    color: colors.textOnBrandMuted,
  },
  heroIconBox: {
    width: 48,
    height: 48,
    borderRadius: radius.md,
    backgroundColor: "rgba(255,255,255,0.14)",
    alignItems: "center",
    justifyContent: "center",
  },
  miniSummaryRow: {
    flexDirection: "row",
    gap: spacing.sm,
  },
  miniCard: {
    flex: 1,
    backgroundColor: colors.surface,
    borderRadius: radius.md,
    borderWidth: 1,
    borderColor: colors.border,
    padding: spacing.md,
    alignItems: "center",
    gap: 4,
    ...shadows.sm,
  },
  miniLabel: {
    ...typography.caption,
    color: colors.textSecondary,
  },
  miniValue: {
    ...typography.bodyMedium,
    fontWeight: "700",
    color: colors.textPrimary,
  },
  sectionBlock: {
    gap: spacing.sm,
  },
  sectionHeader: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
  },
  sectionTitle: {
    ...typography.h3,
    color: colors.textPrimary,
  },
  linkText: {
    ...typography.caption,
    fontWeight: "600",
    color: colors.brandPrimary,
  },
  quickRow: {
    flexDirection: "row",
    gap: spacing.sm,
  },
  quickTile: {
    flex: 1,
    backgroundColor: colors.surface,
    borderRadius: radius.md,
    borderWidth: 1,
    borderColor: colors.border,
    paddingVertical: spacing.md,
    paddingHorizontal: spacing.xs,
    alignItems: "center",
    gap: spacing.xs,
    ...shadows.sm,
  },
  quickIconBox: {
    width: 38,
    height: 38,
    borderRadius: radius.sm,
    backgroundColor: colors.brandPrimarySoft,
    alignItems: "center",
    justifyContent: "center",
  },
  quickLabel: {
    ...typography.caption,
    fontSize: 11,
    fontWeight: "600",
    color: colors.textPrimary,
    textAlign: "center",
  },
  txList: {
    backgroundColor: colors.surface,
    borderRadius: radius.lg,
    borderWidth: 1,
    borderColor: colors.border,
    paddingHorizontal: spacing.md,
    ...shadows.sm,
  },
  txRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: spacing.md,
    paddingVertical: spacing.md,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: colors.border,
  },
  txIconCircle: {
    width: 36,
    height: 36,
    borderRadius: 18,
    backgroundColor: colors.brandPrimary,
    alignItems: "center",
    justifyContent: "center",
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
  mutedText: {
    ...typography.caption,
    color: colors.textSecondary,
  },
});
