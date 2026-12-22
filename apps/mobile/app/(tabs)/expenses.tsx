import { useState } from "react";
import { Pressable, RefreshControl, StyleSheet, Text, View } from "react-native";
import { useRouter } from "expo-router";
import { Ionicons } from "@expo/vector-icons";
import { ScreenContainer } from "@/components/ui";
import { useAuth, useSignedInAccount } from "@/features/auth/AuthProvider";
import { ExpenseList, ExpenseScreenHeader, FilterChips } from "@/features/expenses/components";
import { expenseDraftStore } from "@/features/expenses/draft-store";
import {
  canCreateExpenses,
  type ExpenseFilter,
  type IconName,
} from "@/features/expenses/presentation";
import { useExpenseListData, useReloadOnRefocus } from "@/features/expenses/use-expense-data";
import { sumMoney } from "@/lib/decimal";
import { formatMoney } from "@/lib/format";
import { useOutbox } from "@/offline/outbox";
import type { Expense } from "@/types/expenses";
import { colors, radius, shadows, spacing, typography } from "@/theme";

/** Section 3 · Page 8 — Expenses Overview. Data: GET expenses, GET expense-categories. */
export default function ExpensesOverviewScreen() {
  const router = useRouter();
  const { activeMembership } = useAuth();
  const account = useSignedInAccount();
  const { expenses, isRefreshing, categoryNames, reload } = useExpenseListData();
  const [filter, setFilter] = useState<ExpenseFilter>("all");
  const { entries } = useOutbox();
  useReloadOnRefocus(reload);

  const role = activeMembership?.role ?? null;
  const businessId = activeMembership?.businessId ?? null;
  const mayCreate = role !== null && canCreateExpenses(role);
  const waiting = entries.filter(
    (e) => e.operation.kind === "expense.save" && e.operation.businessId === businessId,
  );
  const initial = (account?.profile?.fullName ?? account?.user.email ?? "?")
    .trim()
    .charAt(0)
    .toUpperCase();

  const startNewExpense = () => {
    if (!businessId) return;
    expenseDraftStore.startNew(businessId);
    router.push("/expenses/new");
  };

  return (
    <View style={styles.flex}>
      <ScreenContainer
        refreshControl={
          <RefreshControl
            refreshing={isRefreshing}
            onRefresh={reload}
            colors={[colors.brandPrimary]}
            tintColor={colors.brandPrimary}
          />
        }
        contentStyle={styles.content}
      >
        <ExpenseScreenHeader
          right={
            <Pressable
              onPress={() => router.push("/profile")}
              accessibilityRole="button"
              accessibilityLabel="Open profile"
              style={styles.avatar}
            >
              <Text style={styles.avatarText}>{initial}</Text>
            </Pressable>
          }
        />

        <View style={styles.heading}>
          <Text style={styles.title} accessibilityRole="header">
            Expenses
          </Text>
          <Text style={styles.subtitle}>Track and manage your business expenses</Text>
        </View>

        {waiting.length > 0 ? (
          <Pressable
            onPress={() => router.push("/sync")}
            accessibilityRole="button"
            accessibilityLabel={`${waiting.length} expenses saved on this phone, not sent yet. Open sync`}
            style={styles.waitingCard}
          >
            <View style={styles.waitingHeader}>
              <Ionicons name="cloud-upload-outline" size={18} color={colors.goldStrong} />
              <Text style={styles.waitingTitle}>Saved on this phone, not sent yet</Text>
              <Ionicons name="chevron-forward" size={16} color={colors.goldStrong} />
            </View>
            {waiting.map((entry) => (
              <View key={entry.id} style={styles.waitingRow}>
                <Text style={styles.waitingName} numberOfLines={1}>
                  {entry.title.replace(/^Expense: /, "")}
                </Text>
                <Text style={styles.waitingMeta} numberOfLines={1}>
                  {entry.subtitle}
                  {entry.status === "failed" || entry.status === "conflict" ? " · Needs review" : ""}
                </Text>
              </View>
            ))}
          </Pressable>
        ) : null}

        <FilterChips value={filter} onChange={setFilter} />

        {expenses.status === "ready" ? <Summary expenses={expenses.data} /> : null}

        <Pressable
          onPress={() => router.push("/expenses/mine")}
          accessibilityRole="link"
          style={styles.mineLink}
        >
          <Ionicons name="person-circle-outline" size={20} color={colors.brandPrimary} />
          <Text style={styles.mineText}>My Submitted Expenses</Text>
          <Ionicons name="chevron-forward" size={18} color={colors.brandPrimary} />
        </Pressable>

        <ExpenseList
          state={expenses}
          filter={filter}
          categoryNames={categoryNames}
          onOpen={(expense) => router.push({ pathname: "/expenses/[expenseId]", params: { expenseId: expense.id } })}
          onRetry={reload}
          emptyHint={
            mayCreate
              ? "Tap + to record a new business expense."
              : "Expenses you can access will appear here."
          }
        />
      </ScreenContainer>

      {mayCreate ? (
        <Pressable
          onPress={startNewExpense}
          accessibilityRole="button"
          accessibilityLabel="Add expense"
          style={({ pressed }) => [styles.fab, pressed && styles.fabPressed]}
        >
          <Ionicons name="add" size={30} color={colors.textOnBrand} />
        </Pressable>
      ) : null}
    </View>
  );
}

/** Totals computed exactly from the loaded rows (voided expenses excluded). */
function Summary({ expenses }: { expenses: Expense[] }) {
  const counted = expenses.filter((expense) => expense.status !== "voided");
  const currencies = new Set(counted.map((expense) => expense.currency));
  const total =
    currencies.size <= 1 ? sumMoney(counted.map((expense) => expense.amount)) : null;
  const currency = [...currencies][0] ?? "ETB";
  const pending = expenses.filter((expense) => expense.status === "pending_approval").length;
  const approved = expenses.filter(
    (expense) => expense.status === "approved" || expense.status === "posted",
  ).length;

  return (
    <View style={styles.summary}>
      <SummaryCard
        icon="document-text"
        label="Total"
        value={total !== null ? formatMoney(total, currency) : "Mixed currencies"}
      />
      <SummaryCard icon="time-outline" label="Pending" value={String(pending)} />
      <SummaryCard icon="checkmark-circle" label="Approved" value={String(approved)} />
    </View>
  );
}

function SummaryCard({
  icon,
  label,
  value,
}: {
  icon: IconName;
  label: string;
  value: string;
}) {
  return (
    <View style={styles.summaryCard} accessible accessibilityLabel={`${label}: ${value}`}>
      <Ionicons name={icon} size={22} color={colors.brandPrimary} />
      <Text style={styles.summaryLabel}>{label}</Text>
      <Text style={styles.summaryValue} numberOfLines={2} adjustsFontSizeToFit>
        {value}
      </Text>
    </View>
  );
}

const styles = StyleSheet.create({
  flex: {
    flex: 1,
    backgroundColor: colors.background,
  },
  content: {
    gap: spacing.lg,
    paddingBottom: 96,
  },
  avatar: {
    width: 36,
    height: 36,
    borderRadius: 18,
    backgroundColor: colors.brandPrimary,
    alignItems: "center",
    justifyContent: "center",
  },
  avatarText: {
    ...typography.label,
    color: colors.textOnBrand,
  },
  heading: {
    gap: 2,
  },
  title: {
    ...typography.display,
    color: colors.textPrimary,
  },
  subtitle: {
    ...typography.body,
    color: colors.textSecondary,
  },
  summary: {
    flexDirection: "row",
    gap: spacing.sm,
  },
  summaryCard: {
    flex: 1,
    alignItems: "center",
    gap: 2,
    paddingVertical: spacing.md,
    paddingHorizontal: spacing.xs,
    borderRadius: radius.lg,
    backgroundColor: colors.waveSageLight,
  },
  summaryLabel: {
    ...typography.caption,
    color: colors.textSecondary,
  },
  summaryValue: {
    ...typography.label,
    color: colors.textPrimary,
    textAlign: "center",
  },
  mineLink: {
    minHeight: 44,
    flexDirection: "row",
    alignItems: "center",
    gap: spacing.sm,
  },
  mineText: {
    ...typography.label,
    color: colors.brandPrimary,
    flex: 1,
  },
  waitingCard: {
    backgroundColor: colors.goldSoft,
    borderRadius: radius.lg,
    borderWidth: 1,
    borderColor: colors.goldOnDark,
    padding: spacing.md,
    gap: spacing.sm,
  },
  waitingHeader: {
    flexDirection: "row",
    alignItems: "center",
    gap: spacing.xs,
  },
  waitingTitle: {
    ...typography.label,
    color: colors.goldStrong,
    flex: 1,
  },
  waitingRow: {
    gap: 2,
  },
  waitingName: {
    ...typography.bodyMedium,
    color: colors.textPrimary,
  },
  waitingMeta: {
    ...typography.caption,
    color: colors.textSecondary,
  },
  fab: {
    position: "absolute",
    right: spacing.lg,
    bottom: spacing.lg,
    width: 56,
    height: 56,
    borderRadius: 28,
    backgroundColor: colors.brandPrimary,
    alignItems: "center",
    justifyContent: "center",
    ...shadows.md,
  },
  fabPressed: {
    opacity: 0.85,
  },
});
