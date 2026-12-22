import { useCallback, useState } from "react";
import { Pressable, RefreshControl, StyleSheet, Text, View } from "react-native";
import { useFocusEffect, useRouter } from "expo-router";
import { Ionicons } from "@expo/vector-icons";
import {
  Badge,
  EmptyState,
  ErrorState,
  LoadingState,
  ScreenContainer,
  type BadgeTone,
  BrandHeader,
} from "@/components/ui";
import { parseBusinessMembersEnvelope } from "@/features/approvals/parsers";
import { useSafeBack } from "@/hooks/use-safe-back";
import { useAuth, useSignedInAccount } from "@/features/auth/AuthProvider";
import { useBusinessResource } from "@/features/dashboard/use-business-resource";
import { parseFounderTransactionsList } from "@/features/finance/parsers";
import { formatDate, formatMoney, humanizeEnum } from "@/lib/format";
import { colors, radius, shadows, spacing, typography } from "@/theme";

type TxFilter = "all" | "posted" | "pending_approval" | "reversed";

const STATUS_TONE: Record<string, BadgeTone> = {
  posted: "success",
  pending_approval: "warning",
  rejected: "danger",
  reversed: "neutral",
};

export default function FounderTransactionsScreen() {
  const router = useRouter();
  const goBack = useSafeBack("/(tabs)/finance");
  const account = useSignedInAccount();
  const { activeMembership } = useAuth();
  const [filter, setFilter] = useState<TxFilter>("all");
  const [reloadToken, setReloadToken] = useState(0);
  // Reload the user asked for by pulling; the spinner follows the real requests.
  const [pullToken, setPullToken] = useState<number | null>(null);

  const businessId = activeMembership?.businessId ?? null;
  const query = filter === "all" ? "?limit=100" : `?status=${filter}&limit=100`;

  const txsRes = useBusinessResource(
    businessId
      ? `/api/v1/businesses/${encodeURIComponent(businessId)}/founder-finance-transactions${query}`
      : null,
    parseFounderTransactionsList,
    reloadToken,
  );
  const membersRes = useBusinessResource(
    businessId ? `/api/businesses/${encodeURIComponent(businessId)}` : null,
    parseBusinessMembersEnvelope,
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
    pullToken === reloadToken && (txsRes.isRefreshing || membersRes.isRefreshing);

  if (!account || !activeMembership) {
    return null;
  }

  const memberNameById = new Map<string, string>(
    membersRes.state.status === "ready"
      ? membersRes.state.data.map((m) => [m.userId, m.fullName])
      : [],
  );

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
        <Text style={styles.title}>Founder Transactions</Text>
        <Text style={styles.subtitle}>
          Contributions, loans, advances, salary, and reversals
        </Text>
      </View>

      <View style={styles.filterRow}>
        {(
          [
            { key: "all", label: "All" },
            { key: "posted", label: "Posted" },
            { key: "pending_approval", label: "Pending" },
            { key: "reversed", label: "Reversed" },
          ] as const
        ).map((tab) => {
          const active = filter === tab.key;
          return (
            <Pressable
              key={tab.key}
              onPress={() => setFilter(tab.key)}
              accessibilityRole="button"
              accessibilityState={{ selected: active }}
              style={({ pressed }) => [
                styles.pill,
                active ? styles.pillActive : styles.pillInactive,
                pressed && styles.pressed,
              ]}
            >
              <Text
                style={[
                  styles.pillText,
                  active ? styles.pillTextActive : styles.pillTextInactive,
                ]}
              >
                {tab.label}
              </Text>
            </Pressable>
          );
        })}
      </View>

      {txsRes.state.status === "loading" ? (
        <LoadingState message="Loading founder transactions..." />
      ) : txsRes.state.status === "forbidden" ? (
        <EmptyState
          icon="lock-closed-outline"
          title="Access Restricted"
          description={txsRes.state.message}
        />
      ) : txsRes.state.status === "error" ? (
        <ErrorState
          message={txsRes.state.message}
          onRetry={() => setReloadToken((n) => n + 1)}
        />
      ) : txsRes.state.data.length === 0 ? (
        <EmptyState
          icon="swap-horizontal-outline"
          title="No Founder Transactions"
          description="No transactions match this filter."
        />
      ) : (
        <View style={styles.list}>
          {txsRes.state.data.map((tx) => {
            const founderName = tx.founderUserId
              ? memberNameById.get(tx.founderUserId)
              : null;
            return (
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
                  styles.txCard,
                  pressed && styles.pressed,
                ]}
              >
                <View style={styles.iconCircle}>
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

                <View style={styles.cardBody}>
                  <Text style={styles.txTitle} numberOfLines={1}>
                    {tx.description || humanizeEnum(tx.transactionType)}
                  </Text>
                  <Text style={styles.txMeta} numberOfLines={1}>
                    {humanizeEnum(tx.transactionType)}
                    {founderName ? ` · ${founderName}` : ""}
                  </Text>
                  <Text style={styles.txDate}>
                    {formatDate(tx.transactionDate)}
                  </Text>
                </View>

                <View style={styles.cardRight}>
                  <Text style={styles.txAmount}>
                    {formatMoney(tx.amount, tx.currency)}
                  </Text>
                  <Badge
                    label={humanizeEnum(tx.status)}
                    tone={STATUS_TONE[tx.status] ?? "neutral"}
                  />
                </View>
              </Pressable>
            );
          })}
        </View>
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
  filterRow: {
    flexDirection: "row",
    flexWrap: "wrap",
    gap: spacing.sm,
  },
  pill: {
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.sm,
    borderRadius: radius.pill,
    borderWidth: 1,
  },
  pillActive: {
    backgroundColor: colors.brandPrimary,
    borderColor: colors.brandPrimary,
  },
  pillInactive: {
    backgroundColor: colors.surface,
    borderColor: colors.border,
  },
  pillText: {
    ...typography.caption,
    fontWeight: "600",
  },
  pillTextActive: {
    color: colors.textOnBrand,
  },
  pillTextInactive: {
    color: colors.textSecondary,
  },
  list: {
    gap: spacing.md,
  },
  txCard: {
    backgroundColor: colors.surface,
    borderRadius: radius.lg,
    borderWidth: 1,
    borderColor: colors.border,
    padding: spacing.md,
    flexDirection: "row",
    alignItems: "center",
    gap: spacing.md,
    ...shadows.sm,
  },
  iconCircle: {
    width: 38,
    height: 38,
    borderRadius: 19,
    backgroundColor: colors.brandPrimary,
    alignItems: "center",
    justifyContent: "center",
  },
  cardBody: {
    flex: 1,
    gap: 2,
  },
  txTitle: {
    ...typography.bodyMedium,
    fontWeight: "600",
    color: colors.textPrimary,
  },
  txMeta: {
    ...typography.caption,
    color: colors.textSecondary,
  },
  txDate: {
    ...typography.caption,
    color: colors.textMuted,
  },
  cardRight: {
    alignItems: "flex-end",
    gap: 4,
  },
  txAmount: {
    ...typography.bodyMedium,
    fontWeight: "700",
    color: colors.textPrimary,
  },
});
