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
  HeaderIconButton,
} from "@/components/ui";
import { useAuth, useSignedInAccount } from "@/features/auth/AuthProvider";
import {
  parseApprovalInbox,
  parseExpenses,
} from "@/features/dashboard/parsers";
import { useBusinessResource } from "@/features/dashboard/use-business-resource";
import { formatDate, formatMoney, humanizeEnum } from "@/lib/format";
import { colors, radius, shadows, spacing, typography } from "@/theme";

type FilterTab = "pending" | "approved" | "rejected";

interface ApprovalListItem {
  key: string;
  expenseId: string;
  title: string;
  referenceNumber: string;
  amount: string;
  currency: string;
  date: string | null;
  statusLabel: string;
  statusTone: BadgeTone;
}

export default function ApprovalInboxScreen() {
  const router = useRouter();
  const account = useSignedInAccount();
  const { activeMembership } = useAuth();
  const [filter, setFilter] = useState<FilterTab>("pending");
  const [reloadToken, setReloadToken] = useState(0);

  const businessId = activeMembership?.businessId ?? null;
  const base = businessId
    ? `/api/v1/businesses/${encodeURIComponent(businessId)}`
    : null;
  const isPartner = activeMembership?.role === "partner";

  const inbox = useBusinessResource(
    base && isPartner ? `${base}/approval-inbox` : null,
    parseApprovalInbox,
    reloadToken,
  );
  const expenses = useBusinessResource(
    base ? `${base}/expenses` : null,
    parseExpenses,
    reloadToken,
  );

  // Refresh whenever the screen regains focus (e.g., returning after approve/reject).
  useFocusEffect(
    useCallback(() => {
      setReloadToken((n) => n + 1);
    }, []),
  );

  const handleRefresh = useCallback(() => {
    setReloadToken((n) => n + 1);
  }, []);

  if (!account || !activeMembership) {
    return null;
  }

  const pendingCount =
    isPartner && inbox.state.status === "ready" ? inbox.state.data.length : 0;

  const activeItems = buildFilteredItems(filter, isPartner, inbox.state, expenses.state);

  return (
    <ScreenContainer
      refreshControl={
        <RefreshControl
          refreshing={inbox.isRefreshing || expenses.isRefreshing}
          onRefresh={handleRefresh}
          colors={[colors.brandPrimary]}
          tintColor={colors.brandPrimary}
        />
      }
    >
      {/* Header matching Section 4 Page 15 reference */}
      <BrandHeader
        onBack={router.canGoBack() ? () => router.back() : undefined}
        right={
          <HeaderIconButton
            icon="notifications-outline"
            label="Pending approvals"
            onPress={() => setFilter("pending")}
            badge={pendingCount > 0}
          />
        }
      />

      <View style={styles.headingBlock}>
        <Text style={styles.title}>Approvals</Text>
        <Text style={styles.subtitle}>
          Review and approve pending requests
        </Text>
      </View>

      {/* Filter Pills: Pending (N), Approved, Rejected */}
      <View style={styles.filterRow}>
        <FilterPill
          label={isPartner ? `Pending (${pendingCount})` : "Pending"}
          active={filter === "pending"}
          onPress={() => setFilter("pending")}
        />
        <FilterPill
          label="Approved"
          active={filter === "approved"}
          onPress={() => setFilter("approved")}
        />
        <FilterPill
          label="Rejected"
          active={filter === "rejected"}
          onPress={() => setFilter("rejected")}
        />
      </View>

      {/* List Content */}
      {activeItems.kind === "forbidden" ? (
        <EmptyState
          icon="lock-closed-outline"
          title="Partner Access Required"
          description={activeItems.message}
        />
      ) : activeItems.kind === "loading" ? (
        <LoadingState message="Loading approval requests..." />
      ) : activeItems.kind === "error" ? (
        <ErrorState
          message={activeItems.message}
          onRetry={() => setReloadToken((n) => n + 1)}
        />
      ) : activeItems.items.length === 0 ? (
        <EmptyState
          icon="checkmark-done-outline"
          title={
            filter === "pending"
              ? "No Pending Approvals"
              : filter === "approved"
                ? "No Approved Requests"
                : "No Rejected Requests"
          }
          description={
            filter === "pending"
              ? "All submitted expense requests on your current revision have been reviewed."
              : `No ${filter} expense requests found for this business.`
          }
        />
      ) : (
        <View style={styles.list}>
          {activeItems.items.map((item) => (
            <Pressable
              key={item.key}
              onPress={() =>
                router.push({
                  pathname: "/approvals/[expenseId]",
                  params: { expenseId: item.expenseId },
                })
              }
              accessibilityRole="button"
              accessibilityLabel={`${item.title}, ${formatMoney(item.amount, item.currency)}, ${item.statusLabel}`}
              style={({ pressed }) => [
                styles.requestCard,
                pressed && styles.pressed,
              ]}
            >
              <View style={styles.cardIconBox}>
                <Ionicons
                  name="document-text-outline"
                  size={20}
                  color={colors.brandPrimary}
                />
              </View>

              <View style={styles.cardBody}>
                <Text style={styles.cardTitle} numberOfLines={1}>
                  {item.title}
                </Text>
                <Text style={styles.cardAmount}>
                  {formatMoney(item.amount, item.currency)}
                </Text>
                <Text style={styles.cardDate}>
                  {item.referenceNumber} · {formatDate(item.date)}
                </Text>
              </View>

              <View style={styles.cardRight}>
                <Badge label={item.statusLabel} tone={item.statusTone} />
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

function buildFilteredItems(
  filter: FilterTab,
  isPartner: boolean,
  inboxState: ReturnType<typeof useBusinessResource<ReturnType<typeof parseApprovalInbox>>>["state"],
  expensesState: ReturnType<typeof useBusinessResource<ReturnType<typeof parseExpenses>>>["state"],
):
  | { kind: "loading" }
  | { kind: "forbidden"; message: string }
  | { kind: "error"; message: string }
  | { kind: "ready"; items: ApprovalListItem[] } {
  if (filter === "pending") {
    if (!isPartner) {
      return {
        kind: "forbidden",
        message: "Only founding partners can review and approve requests.",
      };
    }
    if (inboxState.status === "loading") return { kind: "loading" };
    if (inboxState.status === "forbidden") {
      return { kind: "forbidden", message: inboxState.message };
    }
    if (inboxState.status === "error") {
      return { kind: "error", message: inboxState.message };
    }
    return {
      kind: "ready",
      items: inboxState.data.map((item) => ({
        key: item.approvalId,
        expenseId: item.expenseId,
        title: item.description || "Expense Request",
        referenceNumber: item.referenceNumber,
        amount: item.amount,
        currency: item.currency,
        date: item.submittedAt,
        statusLabel: "Pending",
        statusTone: "warning",
      })),
    };
  }

  if (expensesState.status === "loading") return { kind: "loading" };
  if (expensesState.status === "forbidden") {
    return { kind: "forbidden", message: expensesState.message };
  }
  if (expensesState.status === "error") {
    return { kind: "error", message: expensesState.message };
  }

  const targetStatuses =
    filter === "approved" ? new Set(["approved", "posted"]) : new Set(["rejected"]);

  return {
    kind: "ready",
    items: expensesState.data
      .filter((e) => targetStatuses.has(e.status))
      .map((e) => ({
        key: e.id,
        expenseId: e.id,
        title: e.description || "Expense Request",
        referenceNumber: e.referenceNumber,
        amount: e.amount,
        currency: e.currency,
        date: e.expenseDate,
        statusLabel: humanizeEnum(e.status),
        statusTone: filter === "approved" ? "success" : "danger",
      })),
  };
}

function FilterPill({
  label,
  active,
  onPress,
}: {
  label: string;
  active: boolean;
  onPress: () => void;
}) {
  return (
    <Pressable
      onPress={onPress}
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
        {label}
      </Text>
    </Pressable>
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
    gap: spacing.sm,
  },
  pill: {
    minHeight: 40,
    justifyContent: "center",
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
  requestCard: {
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
  cardIconBox: {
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
  cardAmount: {
    ...typography.h3,
    fontWeight: "700",
    color: colors.textPrimary,
  },
  cardDate: {
    ...typography.caption,
    color: colors.textMuted,
  },
  cardRight: {
    flexDirection: "row",
    alignItems: "center",
    gap: spacing.xs,
  },
});
