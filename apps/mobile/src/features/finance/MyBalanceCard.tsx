import { Pressable, StyleSheet, Text, View } from "react-native";
import { useRouter } from "expo-router";
import { Card } from "@/components/ui";
import { useAuth } from "@/features/auth/AuthProvider";
import { useBusinessResource } from "@/features/dashboard/use-business-resource";
import { parseDetailedFounderBalances } from "@/features/finance/parsers";
import { useReloadOnFocus } from "@/features/communication/hooks";
import { formatMoney } from "@/lib/format";
import { colors, spacing, typography } from "@/theme";

/** "What the business owes me" for the signed-in founder, from the same figures as Founder Balances. */
export function MyBalanceCard() {
  const router = useRouter();
  const { activeMembership, state } = useAuth();
  const businessId = activeMembership?.businessId ?? null;
  const userId = state.status === "signedIn" ? state.account.user.id : null;
  const [token] = useReloadOnFocus();
  const balances = useBusinessResource(
    businessId
      ? `/api/v1/businesses/${encodeURIComponent(businessId)}/founder-balances`
      : null,
    parseDetailedFounderBalances,
    token,
  );

  if (balances.state.status !== "ready") return null;
  const mine = balances.state.data.founders.find((f) => f.founderUserId === userId);
  if (!mine) return null;
  const currency = balances.state.data.currency;

  return (
    <Card>
      <Text style={styles.title}>Your money with the business</Text>
      <Row label="The business owes you" value={formatMoney(mine.totalPayable, currency)} strong />
      {mine.reimbursementPayable !== "0.00" ? (
        <Row label="  To be paid back to you" value={formatMoney(mine.reimbursementPayable, currency)} />
      ) : null}
      {mine.founderLoansPayable !== "0.00" ? (
        <Row label="  Loans you gave" value={formatMoney(mine.founderLoansPayable, currency)} />
      ) : null}
      <Row label="Money you put in (investment)" value={formatMoney(mine.capitalContributions, currency)} />
      {mine.advancesReceivable !== "0.00" ? (
        <Row label="You owe the business" value={formatMoney(mine.advancesReceivable, currency)} />
      ) : null}
      <Text style={styles.hint}>
        This grows when you record paying an approved expense from your own pocket.
      </Text>
      <Pressable
        onPress={() => router.push("/finance/founder-balances")}
        accessibilityRole="button"
        hitSlop={8}
      >
        <Text style={styles.link}>See all founders</Text>
      </Pressable>
    </Card>
  );
}

function Row({ label, value, strong }: { label: string; value: string; strong?: boolean }) {
  return (
    <View style={styles.row}>
      <Text style={styles.label}>{label}</Text>
      <Text style={[styles.value, strong && styles.strong]}>{value}</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  title: { ...typography.h3, color: colors.textPrimary, marginBottom: spacing.sm },
  row: { flexDirection: "row", justifyContent: "space-between", paddingVertical: spacing.xs, gap: spacing.md },
  label: { ...typography.body, color: colors.textSecondary, flex: 1 },
  value: { ...typography.bodyMedium, color: colors.textPrimary },
  strong: { fontWeight: "700" },
  hint: { ...typography.caption, color: colors.textMuted, marginTop: spacing.sm },
  link: { ...typography.label, color: colors.brandPrimary, marginTop: spacing.sm },
});
