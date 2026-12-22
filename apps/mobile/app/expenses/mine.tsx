import { useMemo, useState } from "react";
import { RefreshControl, StyleSheet, Text } from "react-native";
import { useRouter } from "expo-router";
import { ScreenContainer } from "@/components/ui";
import type { ResourceState } from "@/features/dashboard/use-business-resource";
import { ExpenseList, ExpenseScreenHeader, FilterChips } from "@/features/expenses/components";
import type { ExpenseFilter } from "@/features/expenses/presentation";
import {
  useExpenseContext,
  useExpenseListData,
  useReloadOnRefocus,
} from "@/features/expenses/use-expense-data";
import type { Expense } from "@/types/expenses";
import { colors, spacing, typography } from "@/theme";

/**
 * Section 3 · Page 14 — My Submitted Expenses.
 * Data: GET expenses filtered to rows created by the signed-in user
 * (`createdByUserId`). Staff already receive only their own rows from the API.
 */
export default function MyExpensesScreen() {
  const router = useRouter();
  const { userId } = useExpenseContext();
  const { expenses, isRefreshing, categoryNames, reload } = useExpenseListData();
  const [filter, setFilter] = useState<ExpenseFilter>("all");
  useReloadOnRefocus(reload);

  const mine = useMemo<ResourceState<Expense[]>>(
    () =>
      expenses.status === "ready"
        ? {
            status: "ready",
            data: expenses.data.filter((expense) => expense.createdByUserId === userId),
          }
        : expenses,
    [expenses, userId],
  );

  const goBack = () => (router.canGoBack() ? router.back() : router.replace("/(tabs)/expenses"));

  return (
    <ScreenContainer
      contentStyle={styles.content}
      refreshControl={
        <RefreshControl
          refreshing={isRefreshing}
          onRefresh={reload}
          colors={[colors.brandPrimary]}
          tintColor={colors.brandPrimary}
        />
      }
    >
      <ExpenseScreenHeader onBack={goBack} />
      <Text style={styles.title} accessibilityRole="header">
        My Submitted Expenses
      </Text>
      <FilterChips value={filter} onChange={setFilter} />
      <ExpenseList
        state={mine}
        filter={filter}
        categoryNames={categoryNames}
        onOpen={(expense) => router.push({ pathname: "/expenses/[expenseId]", params: { expenseId: expense.id } })}
        onRetry={reload}
        emptyHint="Expenses you create will appear here."
      />
    </ScreenContainer>
  );
}

const styles = StyleSheet.create({
  content: {
    gap: spacing.lg,
  },
  title: {
    ...typography.h1,
    color: colors.textPrimary,
  },
});
