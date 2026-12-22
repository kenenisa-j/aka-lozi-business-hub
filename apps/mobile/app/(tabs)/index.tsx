import { useCallback, useState } from "react";
import { Pressable, RefreshControl, StyleSheet, Text, View } from "react-native";
import { useRouter } from "expo-router";
import { OperatorHome } from "@/features/sales/OperatorScreens";
import { Ionicons } from "@expo/vector-icons";
import { BrandLogo } from "@/components/brand/BrandLogo";
import {
  Badge,
  LoadingState,
  Notice,
  ScreenContainer,
  type BadgeTone,
} from "@/components/ui";
import { useAuth, useSignedInAccount } from "@/features/auth/AuthProvider";
import {
  parseApprovalInbox,
  parseExpenses,
  parseFounderBalances,
  parseInventoryItems,
  sumActiveExpenseAmounts,
  type ExpenseSummary,
} from "@/features/dashboard/parsers";
import {
  useBusinessResource,
  type ResourceState,
} from "@/features/dashboard/use-business-resource";
import { formatDate, formatMoney, humanizeEnum } from "@/lib/format";
import { colors, radius, shadows, spacing, typography } from "@/theme";

const RECENT_EXPENSE_LIMIT = 4;
const INBOX_PREVIEW_LIMIT = 3;

const EXPENSE_STATUS_TONE: Record<string, BadgeTone> = {
  draft: "neutral",
  pending_approval: "warning",
  approved: "brand",
  posted: "success",
  rejected: "danger",
  voided: "neutral",
};

interface QuickActionItem {
  label: string;
  route: "/(tabs)/expenses" | "/procurement" | "/inventory" | "/(tabs)/finance";
  icon: keyof typeof Ionicons.glyphMap;
  iconBg: string;
  iconColor: string;
}

const QUICK_ACTIONS: readonly QuickActionItem[] = [
  {
    label: "Expenses",
    route: "/(tabs)/expenses",
    icon: "receipt-outline",
    iconBg: colors.brandPrimarySoft,
    iconColor: colors.brandPrimary,
  },
  {
    label: "Procurement",
    route: "/procurement",
    icon: "cart-outline",
    iconBg: colors.brandPrimarySoft,
    iconColor: colors.brandPrimary,
  },
  {
    label: "Inventory",
    route: "/inventory",
    icon: "cube-outline",
    iconBg: colors.brandPrimarySoft,
    iconColor: colors.brandPrimary,
  },
  {
    label: "Finance",
    route: "/(tabs)/finance",
    icon: "wallet-outline",
    iconBg: colors.accentSoft,
    iconColor: colors.accent,
  },
];

function FounderDashboardScreen() {
  const router = useRouter();
  const account = useSignedInAccount();
  const { activeMembership, reloadAccount } = useAuth();
  const [reloadToken, setReloadToken] = useState(0);
  const [pulling, setPulling] = useState(false);
  const [accountError, setAccountError] = useState<string | null>(null);

  const businessId = activeMembership?.businessId ?? null;
  const base = businessId
    ? `/api/v1/businesses/${encodeURIComponent(businessId)}`
    : null;
  const isPartner = activeMembership?.role === "partner";

  const expenses = useBusinessResource(
    base ? `${base}/expenses` : null,
    parseExpenses,
    reloadToken,
  );
  const inbox = useBusinessResource(
    base && isPartner ? `${base}/approval-inbox` : null,
    parseApprovalInbox,
    reloadToken,
  );
  const founderBalances = useBusinessResource(
    base ? `${base}/founder-balances` : null,
    parseFounderBalances,
    reloadToken,
  );
  const inventory = useBusinessResource(
    base ? `${base}/inventory-items` : null,
    parseInventoryItems,
    reloadToken,
  );

  const reloadSections = useCallback(() => setReloadToken((n) => n + 1), []);

  const handlePullToRefresh = useCallback(async () => {
    setPulling(true);
    reloadSections();
    try {
      setAccountError(await reloadAccount());
    } finally {
      setPulling(false);
    }
  }, [reloadAccount, reloadSections]);

  if (!account || !activeMembership) {
    return null;
  }

  const userName = account.profile?.fullName || account.user.email || "Member";
  const avatarInitial = userName.trim().charAt(0).toUpperCase() || "U";
  const todayLabel = formatDate(new Date().toISOString());
  const canSwitchBusiness = account.memberships.length > 1;
  const pendingCount =
    isPartner && inbox.state.status === "ready" ? inbox.state.data.length : 0;
  // Expenses still pending overall but already voted on by this founder, so
  // they wait on the other founders. Shown so "0 for you" isn't mistaken for
  // "nothing pending" while the Recent list shows a pending expense.
  const waitingOnOthers =
    isPartner && inbox.state.status === "ready" && expenses.state.status === "ready"
      ? Math.max(
          0,
          expenses.state.data.filter((e) => e.status === "pending_approval").length -
            inbox.state.data.length,
        )
      : null;

  return (
    <ScreenContainer
      refreshControl={
        <RefreshControl
          refreshing={pulling}
          onRefresh={() => void handlePullToRefresh()}
          colors={[colors.brandPrimary]}
          tintColor={colors.brandPrimary}
        />
      }
    >
      {/* 1. Header */}
      <View style={styles.headerBar}>
        <BrandLogo width={76} />

        <View style={styles.headerActions}>
          <Pressable
            onPress={() => router.push("/(tabs)/approvals")}
            accessibilityRole="button"
            accessibilityLabel={
              pendingCount > 0
                ? `Notifications, ${pendingCount} pending approvals`
                : "Notifications"
            }
            style={({ pressed }) => [
              styles.bellButton,
              pressed && styles.pressed,
            ]}
          >
            <Ionicons
              name="notifications-outline"
              size={22}
              color={colors.textPrimary}
            />
            {pendingCount > 0 ? (
              <View style={styles.bellBadge}>
                <Text style={styles.bellBadgeText}>
                  {pendingCount > 99 ? "99+" : String(pendingCount)}
                </Text>
              </View>
            ) : null}
          </Pressable>

          <Pressable
            onPress={() => router.push("/profile")}
            accessibilityRole="button"
            accessibilityLabel="Open profile and settings"
            style={({ pressed }) => [
              styles.avatarCircle,
              pressed && styles.pressed,
            ]}
          >
            <Text style={styles.avatarInitial}>{avatarInitial}</Text>
          </Pressable>
        </View>
      </View>

      {accountError ? <Notice tone="warning" message={accountError} /> : null}

      {/* 2. Welcome Banner */}
      <View style={styles.welcomeCard}>
        <View style={styles.welcomeTextCol}>
          <Text style={styles.welcomeEyebrow}>Welcome back,</Text>
          <Text style={styles.welcomeName} numberOfLines={1}>
            {userName}
          </Text>
          <Text style={styles.welcomeDate}>{todayLabel}</Text>

          <Pressable
            onPress={canSwitchBusiness ? () => router.push("/profile") : undefined}
            disabled={!canSwitchBusiness}
            accessibilityRole={canSwitchBusiness ? "button" : undefined}
            accessibilityLabel={
              canSwitchBusiness
                ? `Active business ${activeMembership.businessName}. Tap to switch.`
                : `Active business ${activeMembership.businessName}`
            }
            style={({ pressed }) => [
              styles.workspacePill,
              pressed && canSwitchBusiness && styles.pressed,
            ]}
          >
            <Ionicons
              name="business-outline"
              size={13}
              color={colors.goldOnDark}
            />
            <Text style={styles.workspacePillText} numberOfLines={1}>
              {activeMembership.businessName} ·{" "}
              {humanizeEnum(activeMembership.role)}
            </Text>
            {canSwitchBusiness ? (
              <Ionicons name="chevron-down" size={13} color={colors.textOnBrandSoft} />
            ) : null}
          </Pressable>
        </View>

        <View style={styles.welcomeGraphic} aria-hidden>
          <Ionicons
            name="trending-up-outline"
            size={28}
            color="rgba(255,255,255,0.28)"
          />
          <View style={styles.miniBars}>
            <View style={[styles.miniBar, { height: 12 }]} />
            <View style={[styles.miniBar, { height: 20 }]} />
            <View style={[styles.miniBar, { height: 28 }]} />
          </View>
        </View>
      </View>

      {/* 3. Business Summary (2x2 Grid) */}
      <View style={styles.summaryGrid}>
        <View style={styles.summaryRow}>
          <SummaryCard
            icon="wallet-outline"
            iconBg={colors.brandPrimarySoft}
            iconColor={colors.brandPrimary}
            label="Total Expenses"
            value={summaryMetricValue(expenses.state, (rows) => {
              const sum = sumActiveExpenseAmounts(rows);
              return formatMoney(sum.amount, sum.currency);
            })}
            caption={
              expenses.state.status === "ready"
                ? `${expenses.state.data.length} recorded`
                : undefined
            }
            onPress={() => router.push("/(tabs)/expenses")}
          />

          <SummaryCard
            icon="checkmark-circle-outline"
            iconBg={colors.goldSoft}
            iconColor={colors.goldStrong}
            label="Waiting for You"
            value={
              !isPartner
                ? "Partner only"
                : summaryMetricValue(inbox.state, (items) =>
                    String(items.length),
                  )
            }
            caption={
              waitingOnOthers
                ? `${waitingOnOthers} waiting on others`
                : undefined
            }
            onPress={() => router.push("/(tabs)/approvals")}
          />
        </View>

        <View style={styles.summaryRow}>
          <SummaryCard
            icon="cash-outline"
            iconBg={colors.brandPrimarySoft}
            iconColor={colors.brandPrimary}
            label="Founder Payable"
            value={summaryMetricValue(founderBalances.state, (b) =>
              formatMoney(b.totalFounderPayable, b.currency),
            )}
            onPress={() => router.push("/(tabs)/finance")}
          />

          <SummaryCard
            icon="cube-outline"
            iconBg={colors.brandPrimarySoft}
            iconColor={colors.brandPrimary}
            label="Inventory Items"
            value={summaryMetricValue(inventory.state, (items) =>
              String(items.length),
            )}
            onPress={() => router.push("/inventory")}
          />
        </View>
      </View>

      {/* 4. Quick Actions */}
      <View style={styles.sectionBlock}>
        <View style={styles.sectionHeaderRow}>
          <Text style={styles.sectionTitle}>Quick Actions</Text>
          <Pressable
            onPress={() => router.push("/(tabs)/more")}
            accessibilityRole="button"
            hitSlop={8}
            style={({ pressed }) => [styles.linkRow, pressed && styles.pressed]}
          >
            <Text style={styles.linkText}>See all →</Text>
          </Pressable>
        </View>

        <View style={styles.quickActionsRow}>
          {QUICK_ACTIONS.map((action) => (
            <Pressable
              key={action.route}
              onPress={() => router.push(action.route)}
              accessibilityRole="button"
              accessibilityLabel={action.label}
              style={({ pressed }) => [
                styles.quickActionTile,
                pressed && styles.pressed,
              ]}
            >
              <View
                style={[
                  styles.quickActionIconBox,
                  { backgroundColor: action.iconBg },
                ]}
              >
                <Ionicons
                  name={action.icon}
                  size={20}
                  color={action.iconColor}
                />
              </View>
              <Text style={styles.quickActionLabel} numberOfLines={1}>
                {action.label}
              </Text>
            </Pressable>
          ))}
        </View>
      </View>

      {/* 5. Pending Approvals */}
      <View style={styles.pendingPanel}>
        <View style={styles.sectionHeaderRow}>
          <View style={styles.panelTitleRow}>
            <Ionicons name="time-outline" size={18} color={colors.brandPrimary} />
            <Text style={styles.sectionTitle}>Waiting for Your Approval</Text>
          </View>
          <Pressable
            onPress={() => router.push("/(tabs)/approvals")}
            accessibilityRole="button"
            hitSlop={8}
            style={({ pressed }) => [styles.linkRow, pressed && styles.pressed]}
          >
            <Text style={styles.linkText}>View all →</Text>
          </Pressable>
        </View>

        {!isPartner ? (
          <View style={styles.stateCard}>
            <Text style={styles.mutedText}>
              Approval inbox is restricted to founding partners.
            </Text>
          </View>
        ) : inbox.state.status === "loading" ? (
          <LoadingState compact message="Loading pending approvals..." />
        ) : inbox.state.status === "forbidden" ? (
          <View style={styles.stateCard}>
            <Text style={styles.mutedText}>{inbox.state.message}</Text>
          </View>
        ) : inbox.state.status === "error" ? (
          <InlineError message={inbox.state.message} onRetry={reloadSections} />
        ) : inbox.state.data.length === 0 ? (
          <View style={styles.stateCard}>
            <Text style={styles.mutedText}>
              {waitingOnOthers
                ? `Nothing needs your vote. ${waitingOnOthers} ${waitingOnOthers === 1 ? "expense is" : "expenses are"} waiting for the other founders.`
                : "No expenses are waiting for your approval."}
            </Text>
          </View>
        ) : (
          <View style={styles.pendingList}>
            {inbox.state.data.slice(0, INBOX_PREVIEW_LIMIT).map((item) => (
              <Pressable
                key={item.approvalId}
                onPress={() => router.push("/(tabs)/approvals")}
                accessibilityRole="button"
                style={({ pressed }) => [
                  styles.pendingRowCard,
                  pressed && styles.pressed,
                ]}
              >
                <View style={styles.pendingDocIcon}>
                  <Ionicons
                    name="document-text-outline"
                    size={18}
                    color={colors.brandPrimary}
                  />
                </View>
                <View style={styles.rowTextCol}>
                  <Text style={styles.rowTitle} numberOfLines={1}>
                    {item.description || item.referenceNumber}
                  </Text>
                  <Text style={styles.rowSubtitle} numberOfLines={1}>
                    {item.referenceNumber} ·{" "}
                    {formatMoney(item.amount, item.currency)}
                  </Text>
                </View>
                <Badge label="Pending" tone="warning" />
              </Pressable>
            ))}
          </View>
        )}
      </View>

      {/* 6. Recent Expenses */}
      <View style={styles.sectionBlock}>
        <View style={styles.sectionHeaderRow}>
          <Text style={styles.sectionTitle}>Recent Expenses</Text>
          <Pressable
            onPress={() => router.push("/(tabs)/expenses")}
            accessibilityRole="button"
            hitSlop={8}
            style={({ pressed }) => [styles.linkRow, pressed && styles.pressed]}
          >
            <Text style={styles.linkText}>View all →</Text>
          </Pressable>
        </View>

        {expenses.state.status === "loading" ? (
          <LoadingState compact message="Loading recent expenses..." />
        ) : expenses.state.status === "forbidden" ? (
          <View style={styles.stateCard}>
            <Text style={styles.mutedText}>{expenses.state.message}</Text>
          </View>
        ) : expenses.state.status === "error" ? (
          <InlineError
            message={expenses.state.message}
            onRetry={reloadSections}
          />
        ) : expenses.state.data.length === 0 ? (
          <View style={styles.stateCard}>
            <Text style={styles.mutedText}>
              No expenses have been recorded yet.
            </Text>
          </View>
        ) : (
          <View style={styles.recentList}>
            {expenses.state.data
              .slice(0, RECENT_EXPENSE_LIMIT)
              .map((expense) => (
                <RecentExpenseRow
                  key={expense.id}
                  expense={expense}
                  onPress={() => router.push("/(tabs)/expenses")}
                />
              ))}
          </View>
        )}
      </View>
    </ScreenContainer>
  );
}

function summaryMetricValue<T>(
  state: ResourceState<T>,
  formatReady: (data: T) => string,
): string {
  switch (state.status) {
    case "loading":
      return "...";
    case "forbidden":
      return "Restricted";
    case "error":
      return "Unavailable";
    case "ready":
      return formatReady(state.data);
  }
}

function SummaryCard({
  icon,
  iconBg,
  iconColor,
  label,
  value,
  caption,
  onPress,
}: {
  icon: keyof typeof Ionicons.glyphMap;
  iconBg: string;
  iconColor: string;
  label: string;
  value: string;
  caption?: string;
  onPress: () => void;
}) {
  return (
    <Pressable
      onPress={onPress}
      accessibilityRole="button"
      accessibilityLabel={`${label}: ${value}`}
      style={({ pressed }) => [styles.summaryCard, pressed && styles.pressed]}
    >
      <View style={styles.summaryTopRow}>
        <View style={[styles.summaryIconBox, { backgroundColor: iconBg }]}>
          <Ionicons name={icon} size={18} color={iconColor} />
        </View>
        <Text style={styles.summaryLabel} numberOfLines={2}>
          {label}
        </Text>
      </View>

      <Text style={styles.summaryValue} numberOfLines={1} adjustsFontSizeToFit>
        {value}
      </Text>

      <View style={styles.summaryFooter}>
        <Text style={styles.summaryCaption} numberOfLines={1}>
          {caption ?? ""}
        </Text>
        <Text style={styles.summaryViewLink}>View →</Text>
      </View>
    </Pressable>
  );
}

function InlineError({
  message,
  onRetry,
}: {
  message: string;
  onRetry: () => void;
}) {
  return (
    <View style={styles.errorCard}>
      <Text style={styles.errorText}>{message}</Text>
      <Pressable
        onPress={onRetry}
        accessibilityRole="button"
        style={({ pressed }) => [styles.retryPill, pressed && styles.pressed]}
      >
        <Text style={styles.retryText}>Retry</Text>
      </Pressable>
    </View>
  );
}

function RecentExpenseRow({
  expense,
  onPress,
}: {
  expense: ExpenseSummary;
  onPress: () => void;
}) {
  return (
    <Pressable
      onPress={onPress}
      accessibilityRole="button"
      style={({ pressed }) => [styles.recentRow, pressed && styles.pressed]}
    >
      <View style={styles.recentIconCircle}>
        <Ionicons name="receipt-outline" size={18} color={colors.textOnBrand} />
      </View>
      <View style={styles.rowTextCol}>
        <Text style={styles.rowTitle} numberOfLines={1}>
          {expense.description || expense.referenceNumber}
        </Text>
        <Text style={styles.rowSubtitle} numberOfLines={1}>
          {formatMoney(expense.amount, expense.currency)}
        </Text>
      </View>
      <View style={styles.recentRightCol}>
        <Text style={styles.recentDate}>{formatDate(expense.expenseDate)}</Text>
        <Badge
          label={humanizeEnum(expense.status)}
          tone={EXPENSE_STATUS_TONE[expense.status] ?? "neutral"}
        />
      </View>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  pressed: {
    opacity: 0.78,
  },
  headerBar: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
  },
  headerActions: {
    flexDirection: "row",
    alignItems: "center",
    gap: spacing.md,
  },
  bellButton: {
    width: 40,
    height: 40,
    borderRadius: 20,
    alignItems: "center",
    justifyContent: "center",
  },
  bellBadge: {
    position: "absolute",
    top: 4,
    right: 2,
    minWidth: 18,
    height: 18,
    borderRadius: 9,
    backgroundColor: colors.danger,
    alignItems: "center",
    justifyContent: "center",
    paddingHorizontal: 4,
  },
  bellBadgeText: {
    color: colors.textOnBrand,
    fontSize: 10,
    fontWeight: "700",
  },
  avatarCircle: {
    width: 38,
    height: 38,
    borderRadius: 19,
    backgroundColor: colors.brandPrimary,
    alignItems: "center",
    justifyContent: "center",
  },
  avatarInitial: {
    ...typography.bodyMedium,
    fontWeight: "700",
    color: colors.textOnBrand,
  },
  welcomeCard: {
    backgroundColor: colors.brandPrimary,
    borderRadius: radius.xl,
    padding: spacing.lg,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: spacing.md,
    ...shadows.md,
  },
  welcomeTextCol: {
    flex: 1,
    gap: 3,
  },
  welcomeEyebrow: {
    ...typography.caption,
    color: colors.textOnBrandSoft,
  },
  welcomeName: {
    ...typography.h1,
    color: colors.textOnBrand,
  },
  welcomeDate: {
    ...typography.caption,
    color: colors.textOnBrandMuted,
  },
  workspacePill: {
    marginTop: spacing.xs,
    alignSelf: "flex-start",
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    backgroundColor: "rgba(255,255,255,0.12)",
    paddingHorizontal: spacing.sm,
    paddingVertical: 4,
    borderRadius: radius.pill,
  },
  workspacePillText: {
    ...typography.caption,
    fontSize: 12,
    color: colors.textOnBrand,
    fontWeight: "500",
  },
  welcomeGraphic: {
    alignItems: "flex-end",
    justifyContent: "flex-end",
    gap: 2,
  },
  miniBars: {
    flexDirection: "row",
    alignItems: "flex-end",
    gap: 4,
  },
  miniBar: {
    width: 8,
    borderRadius: 3,
    backgroundColor: "rgba(255,255,255,0.22)",
  },
  summaryGrid: {
    gap: spacing.md,
  },
  summaryRow: {
    flexDirection: "row",
    gap: spacing.md,
  },
  summaryCard: {
    flex: 1,
    backgroundColor: colors.surface,
    borderRadius: radius.lg,
    borderWidth: 1,
    borderColor: colors.border,
    padding: spacing.md,
    gap: spacing.sm,
    ...shadows.sm,
  },
  summaryTopRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: spacing.sm,
  },
  summaryIconBox: {
    width: 34,
    height: 34,
    borderRadius: radius.sm,
    alignItems: "center",
    justifyContent: "center",
  },
  summaryLabel: {
    ...typography.caption,
    color: colors.textSecondary,
    fontWeight: "500",
    flex: 1,
  },
  summaryValue: {
    ...typography.h2,
    fontWeight: "700",
    color: colors.textPrimary,
  },
  summaryFooter: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
  },
  summaryCaption: {
    ...typography.caption,
    fontSize: 11,
    color: colors.textMuted,
    flex: 1,
  },
  summaryViewLink: {
    ...typography.caption,
    fontSize: 12,
    fontWeight: "600",
    color: colors.brandPrimary,
  },
  sectionBlock: {
    gap: spacing.sm,
  },
  sectionHeaderRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
  },
  sectionTitle: {
    ...typography.h3,
    color: colors.textPrimary,
  },
  linkRow: {
    flexDirection: "row",
    alignItems: "center",
  },
  linkText: {
    ...typography.caption,
    fontWeight: "600",
    color: colors.brandPrimary,
  },
  quickActionsRow: {
    flexDirection: "row",
    gap: spacing.sm,
  },
  quickActionTile: {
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
  quickActionIconBox: {
    width: 38,
    height: 38,
    borderRadius: radius.sm,
    alignItems: "center",
    justifyContent: "center",
  },
  quickActionLabel: {
    ...typography.caption,
    fontSize: 12,
    fontWeight: "600",
    color: colors.textPrimary,
    textAlign: "center",
  },
  pendingPanel: {
    backgroundColor: colors.brandPrimarySoft,
    borderRadius: radius.lg,
    borderWidth: 1,
    borderColor: colors.brandBorder,
    padding: spacing.md,
    gap: spacing.sm,
  },
  panelTitleRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: spacing.xs,
  },
  pendingList: {
    gap: spacing.sm,
  },
  pendingRowCard: {
    backgroundColor: colors.surface,
    borderRadius: radius.md,
    padding: spacing.md,
    flexDirection: "row",
    alignItems: "center",
    gap: spacing.md,
  },
  pendingDocIcon: {
    width: 36,
    height: 36,
    borderRadius: radius.sm,
    backgroundColor: colors.surfaceMuted,
    alignItems: "center",
    justifyContent: "center",
  },
  rowTextCol: {
    flex: 1,
    gap: 2,
  },
  rowTitle: {
    ...typography.bodyMedium,
    color: colors.textPrimary,
  },
  rowSubtitle: {
    ...typography.caption,
    color: colors.textSecondary,
  },
  recentList: {
    backgroundColor: colors.surface,
    borderRadius: radius.lg,
    borderWidth: 1,
    borderColor: colors.border,
    paddingHorizontal: spacing.md,
    ...shadows.sm,
  },
  recentRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: spacing.md,
    paddingVertical: spacing.md,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: colors.border,
  },
  recentIconCircle: {
    width: 36,
    height: 36,
    borderRadius: 18,
    backgroundColor: colors.brandPrimary,
    alignItems: "center",
    justifyContent: "center",
  },
  recentRightCol: {
    alignItems: "flex-end",
    gap: 4,
  },
  recentDate: {
    ...typography.caption,
    fontSize: 11,
    color: colors.textMuted,
  },
  stateCard: {
    backgroundColor: colors.surface,
    borderRadius: radius.md,
    borderWidth: 1,
    borderColor: colors.border,
    padding: spacing.md,
  },
  mutedText: {
    ...typography.caption,
    color: colors.textSecondary,
  },
  errorCard: {
    backgroundColor: colors.surface,
    borderRadius: radius.md,
    borderWidth: 1,
    borderColor: colors.dangerSoft,
    padding: spacing.md,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: spacing.md,
  },
  errorText: {
    ...typography.caption,
    color: colors.danger,
    flex: 1,
  },
  retryPill: {
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.xs,
    borderRadius: radius.sm,
    backgroundColor: colors.brandPrimarySoft,
  },
  retryText: {
    ...typography.caption,
    fontWeight: "600",
    color: colors.brandPrimary,
  },
});

export default function DashboardScreen() {
  const { activeMembership } = useAuth();
  return activeMembership?.role === "sales_operator" ? <OperatorHome /> : <FounderDashboardScreen />;
}
