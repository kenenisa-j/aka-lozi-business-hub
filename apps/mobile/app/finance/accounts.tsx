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
  BrandHeader,
} from "@/components/ui";
import { useSafeBack } from "@/hooks/use-safe-back";
import { useAuth, useSignedInAccount } from "@/features/auth/AuthProvider";
import { useBusinessResource } from "@/features/dashboard/use-business-resource";
import { parseFinancialAccountsList } from "@/features/finance/parsers";
import { formatMoney, humanizeEnum } from "@/lib/format";
import { colors, radius, shadows, spacing, typography } from "@/theme";

export default function FinancialAccountsScreen() {
  const router = useRouter();
  const goBack = useSafeBack("/(tabs)/finance");
  const account = useSignedInAccount();
  const { activeMembership } = useAuth();
  const [reloadToken, setReloadToken] = useState(0);
  // Reload the user asked for by pulling; the spinner follows the real requests.
  const [pullToken, setPullToken] = useState<number | null>(null);

  const businessId = activeMembership?.businessId ?? null;
  const accountsRes = useBusinessResource(
    businessId
      ? `/api/v1/businesses/${encodeURIComponent(businessId)}/financial-accounts`
      : null,
    parseFinancialAccountsList,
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
    pullToken === reloadToken && (accountsRes.isRefreshing);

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
        <Text style={styles.title}>Financial Accounts</Text>
        <Text style={styles.subtitle}>
          Company cash, bank, and mobile money accounts
        </Text>
      </View>

      {accountsRes.state.status === "loading" ? (
        <LoadingState message="Loading financial accounts..." />
      ) : accountsRes.state.status === "forbidden" ? (
        <EmptyState
          icon="lock-closed-outline"
          title="Access Restricted"
          description={accountsRes.state.message}
        />
      ) : accountsRes.state.status === "error" ? (
        <ErrorState
          message={accountsRes.state.message}
          onRetry={() => setReloadToken((n) => n + 1)}
        />
      ) : accountsRes.state.data.length === 0 ? (
        <EmptyState
          icon="business-outline"
          title="No Financial Accounts"
          description="No financial accounts have been configured for this business yet."
        />
      ) : (
        <View style={styles.list}>
          {accountsRes.state.data.map((acc) => (
            <Pressable
              key={acc.id}
              onPress={() =>
                router.push({
                  pathname: "/finance/account/[accountId]",
                  params: { accountId: acc.id },
                })
              }
              accessibilityRole="button"
              style={({ pressed }) => [
                styles.accountCard,
                pressed && styles.pressed,
              ]}
            >
              <View style={styles.iconBox}>
                <Ionicons
                  name={
                    acc.accountType === "cash"
                      ? "cash-outline"
                      : acc.accountType === "mobile_money"
                        ? "phone-portrait-outline"
                        : "business-outline"
                  }
                  size={20}
                  color={colors.brandPrimary}
                />
              </View>

              <View style={styles.cardBody}>
                <Text style={styles.accountName} numberOfLines={1}>
                  {acc.name}
                </Text>
                <Text style={styles.accountMeta}>
                  {humanizeEnum(acc.accountType)} · Opening{" "}
                  {formatMoney(acc.openingBalance, acc.currency)}
                </Text>
              </View>

              <View style={styles.cardRight}>
                <Badge
                  label={acc.isActive ? "Active" : "Inactive"}
                  tone={acc.isActive ? "success" : "neutral"}
                />
                <Ionicons
                  name="chevron-forward"
                  size={18}
                  color={colors.textMuted}
                />
              </View>
            </Pressable>
          ))}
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
  list: {
    gap: spacing.md,
  },
  accountCard: {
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
  accountName: {
    ...typography.bodyMedium,
    fontWeight: "600",
    color: colors.textPrimary,
  },
  accountMeta: {
    ...typography.caption,
    color: colors.textSecondary,
  },
  cardRight: {
    flexDirection: "row",
    alignItems: "center",
    gap: spacing.xs,
  },
});
