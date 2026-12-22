import { StyleSheet, Text, View } from "react-native";
import { useLocalSearchParams, useRouter } from "expo-router";
import { Ionicons } from "@expo/vector-icons";
import { BrandLogo } from "@/components/brand/BrandLogo";
import { Button, ScreenContainer } from "@/components/ui";
import { isFullyApprovedStatus } from "@/features/approvals/parsers";
import { formatMoney } from "@/lib/format";
import { colors, radius, spacing, typography } from "@/theme";

/**
 * Section 4 · Page 17 — Approve Confirmation.
 * "Expense Approved" is shown only when the server's expenseStatus says so;
 * otherwise "Your approval recorded" with the remaining count read back from
 * the server's approval history (omitted if that read failed).
 */
export default function ApproveConfirmationScreen() {
  const router = useRouter();
  const params = useLocalSearchParams<{
    referenceNumber?: string;
    amount?: string;
    currency?: string;
    expenseStatus?: string;
    idempotent?: string;
    approvedCount?: string;
    totalCount?: string;
  }>();

  const referenceNumber = params.referenceNumber ?? "Expense Request";
  const amount = params.amount ?? "";
  const currency = params.currency ?? "ETB";
  const expenseStatus = params.expenseStatus ?? "pending_approval";
  const fullyApproved = isFullyApprovedStatus(expenseStatus);
  const approved = Number.parseInt(params.approvedCount ?? "", 10);
  const total = Number.parseInt(params.totalCount ?? "", 10);
  const known = Number.isInteger(approved) && Number.isInteger(total) && total > 0;
  const remainingCount = known ? Math.max(0, total - approved) : null;
  const replay = params.idempotent === "1";

  return (
    <ScreenContainer>
      <View style={styles.headerCenter}>
        <BrandLogo width={76} />
      </View>

      <View style={styles.centerBlock}>
        <View style={styles.outerRing}>
          <View style={styles.innerCircle}>
            <Ionicons name="checkmark" size={44} color={colors.textOnBrand} />
          </View>
        </View>

        <Text style={styles.title} accessibilityRole="header">
          {fullyApproved ? "Expense Approved!" : "Your Approval Recorded"}
        </Text>

        <Text style={styles.subtitle}>
          {fullyApproved
            ? `All three founders have approved ${referenceNumber}${
                amount ? ` (${formatMoney(amount, currency)})` : ""
              }.`
            : `Your approval for ${referenceNumber}${
                amount ? ` (${formatMoney(amount, currency)})` : ""
              } ${replay ? "was already recorded" : "has been recorded"}. The expense is not approved until all three founders approve.`}
        </Text>

        <View style={styles.nextStepBanner}>
          <View style={styles.nextStepIcon}>
            <Ionicons name="checkmark" size={14} color={colors.textOnBrand} />
          </View>
          <Text style={styles.nextStepText}>
            {fullyApproved
              ? "All three founders have approved this expense."
              : remainingCount !== null && known
                ? `Next step: Waiting for other approvals (${approved} / ${total} approved, ${remainingCount} remaining).`
                : "Next step: Waiting for the other founders to approve."}
          </Text>
        </View>
      </View>

      <Button
        label="Back to Approvals"
        onPress={() => router.replace("/(tabs)/approvals")}
        variant="primary"
      />
    </ScreenContainer>
  );
}

const styles = StyleSheet.create({
  headerCenter: {
    alignItems: "center",
    paddingTop: spacing.xs,
  },
  centerBlock: {
    alignItems: "center",
    paddingVertical: spacing.xl,
    gap: spacing.md,
  },
  outerRing: {
    width: 112,
    height: 112,
    borderRadius: 56,
    backgroundColor: colors.brandPrimarySoftStrong,
    alignItems: "center",
    justifyContent: "center",
    marginBottom: spacing.sm,
  },
  innerCircle: {
    width: 78,
    height: 78,
    borderRadius: 39,
    backgroundColor: colors.brandPrimary,
    alignItems: "center",
    justifyContent: "center",
  },
  title: {
    ...typography.display,
    fontSize: 24,
    color: colors.textPrimary,
    textAlign: "center",
  },
  subtitle: {
    ...typography.body,
    color: colors.textSecondary,
    textAlign: "center",
    paddingHorizontal: spacing.md,
  },
  nextStepBanner: {
    marginTop: spacing.sm,
    width: "100%",
    backgroundColor: colors.brandPrimarySoft,
    borderRadius: radius.md,
    borderWidth: 1,
    borderColor: colors.brandBorder,
    padding: spacing.md,
    flexDirection: "row",
    alignItems: "center",
    gap: spacing.sm,
  },
  nextStepIcon: {
    width: 24,
    height: 24,
    borderRadius: 12,
    backgroundColor: colors.brandPrimary,
    alignItems: "center",
    justifyContent: "center",
  },
  nextStepText: {
    ...typography.caption,
    fontWeight: "600",
    color: colors.textPrimary,
    flex: 1,
  },
});
