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
import {
  CONTRIBUTION_TYPES,
  parseFounderTransactionsList,
  sumDecimalAmounts,
} from "@/features/finance/parsers";
import { formatDate, formatMoney, humanizeEnum } from "@/lib/format";
import { colors, radius, shadows, spacing, typography } from "@/theme";

const STATUS_TONE: Record<string, BadgeTone> = {
  posted: "success",
  pending_approval: "warning",
  rejected: "danger",
  reversed: "neutral",
};

export default function ContributionsScreen() {
  const router = useRouter();
  const goBack = useSafeBack("/(tabs)/finance");
  const account = useSignedInAccount();
  const { activeMembership } = useAuth();
  const [reloadToken, setReloadToken] = useState(0);
  // Reload the user asked for by pulling; the spinner follows the real requests.
  const [pullToken, setPullToken] = useState<number | null>(null);

  const businessId = activeMembership?.businessId ?? null;
  const txsRes = useBusinessResource(
    businessId
      ? `/api/v1/businesses/${encodeURIComponent(businessId)}/founder-finance-transactions?limit=100`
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

  const contributions =
    txsRes.state.status === "ready"
      ? txsRes.state.data.filter((t) =>
          CONTRIBUTION_TYPES.has(t.transactionType),
        )
      : [];
  const postedContributions = contributions.filter((t) => t.status === "posted");
  const totalPosted = sumDecimalAmounts(postedContributions);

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
        <Text style={styles.title}>Contributions</Text>
        <Text style={styles.subtitle}>
          Recorded founder capital contributions and investments
        </Text>
      </View>

      {txsRes.state.status === "loading" ? (
        <LoadingState message="Loading contribution records..." />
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
      ) : (
        <>
          <View style={styles.heroCard}>
            <Text style={styles.heroLabel}>Posted Capital Contributions</Text>
            <Text style={styles.heroValue}>
              {totalPosted
                ? formatMoney(totalPosted.amount, totalPosted.currency)
                : "Total unavailable"}
            </Text>
            <Text style={styles.heroMeta}>
              {postedContributions.length} posted · {contributions.length} total
              records
            </Text>
          </View>

          {contributions.length === 0 ? (
            <EmptyState
              icon="cash-outline"
              title="No Contribution Records"
              description="No founder capital contribution transactions have been recorded yet."
            />
          ) : (
            <View style={styles.list}>
              {contributions.map((item) => {
                const contributor = item.founderUserId
                  ? memberNameById.get(item.founderUserId)
                  : null;
                return (
                  <Pressable
                    key={item.id}
                    onPress={() =>
                      router.push({
                        pathname: "/finance/transaction/[transactionId]",
                        params: { transactionId: item.id },
                      })
                    }
                    accessibilityRole="button"
                    style={({ pressed }) => [
                      styles.card,
                      pressed && styles.pressed,
                    ]}
                  >
                    <View style={styles.iconBox}>
                      <Ionicons
                        name="cash-outline"
                        size={20}
                        color={colors.brandPrimary}
                      />
                    </View>

                    <View style={styles.cardBody}>
                      <Text style={styles.cardTitle} numberOfLines={1}>
                        {contributor ?? "Founding Partner"}
                      </Text>
                      <Text style={styles.cardDesc} numberOfLines={1}>
                        {item.description || humanizeEnum(item.transactionType)}
                      </Text>
                      <Text style={styles.cardDate}>
                        {item.externalReference
                          ? `${item.externalReference} · `
                          : ""}
                        {formatDate(item.transactionDate)}
                      </Text>
                    </View>

                    <View style={styles.cardRight}>
                      <Text style={styles.cardAmount}>
                        {formatMoney(item.amount, item.currency)}
                      </Text>
                      <Badge
                        label={humanizeEnum(item.status)}
                        tone={STATUS_TONE[item.status] ?? "neutral"}
                      />
                    </View>
                  </Pressable>
                );
              })}
            </View>
          )}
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
    gap: 4,
    ...shadows.md,
  },
  heroLabel: {
    ...typography.caption,
    color: colors.textOnBrandSoft,
  },
  heroValue: {
    ...typography.display,
    fontSize: 26,
    color: colors.textOnBrand,
  },
  heroMeta: {
    ...typography.caption,
    color: colors.textOnBrandMuted,
  },
  list: {
    gap: spacing.md,
  },
  card: {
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
  iconBox: {
    width: 42,
    height: 42,
    borderRadius: radius.md,
    backgroundColor: colors.brandPrimarySoft,
    alignItems: "center",
    justifyContent: "center",
  },
  cardBody: {
    flex: 1,
    gap: 2,
  },
  cardTitle: {
    ...typography.bodyMedium,
    fontWeight: "600",
    color: colors.textPrimary,
  },
  cardDesc: {
    ...typography.caption,
    color: colors.textSecondary,
  },
  cardDate: {
    ...typography.caption,
    color: colors.textMuted,
  },
  cardRight: {
    alignItems: "flex-end",
    gap: 4,
  },
  cardAmount: {
    ...typography.bodyMedium,
    fontWeight: "700",
    color: colors.textPrimary,
  },
});
