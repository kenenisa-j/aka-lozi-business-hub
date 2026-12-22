import type { ReactNode } from "react";
import { Pressable, ScrollView, StyleSheet, Text, View } from "react-native";
import { Ionicons } from "@expo/vector-icons";
import {
  Badge,
  BrandHeader,
  EmptyState,
  ErrorState,
  LoadingState,
  Notice,
} from "@/components/ui";
import type { ResourceState } from "@/features/dashboard/use-business-resource";
import {
  categoryIcon,
  EXPENSE_FILTERS,
  matchesFilter,
  STATUS_PRESENTATION,
  type ExpenseFilter,
} from "@/features/expenses/presentation";
import { formatDate, formatMoney } from "@/lib/format";
import type { Expense } from "@/types/expenses";
import { colors, radius, spacing, typography } from "@/theme";

// ------------------------------------------------------------ header

/** Section 3 name for the shared app header (kept so existing imports stay valid). */
export const ExpenseScreenHeader = BrandHeader;

// ------------------------------------------------------------ filters

export function FilterChips({
  value,
  onChange,
}: {
  value: ExpenseFilter;
  onChange: (filter: ExpenseFilter) => void;
}) {
  return (
    <ScrollView
      horizontal
      showsHorizontalScrollIndicator={false}
      contentContainerStyle={styles.chips}
      accessibilityRole="tablist"
    >
      {EXPENSE_FILTERS.map((filter) => {
        const selected = filter.id === value;
        return (
          <Pressable
            key={filter.id}
            onPress={() => onChange(filter.id)}
            accessibilityRole="tab"
            accessibilityState={{ selected }}
            style={[styles.chip, selected && styles.chipSelected]}
          >
            <Text style={[styles.chipText, selected && styles.chipTextSelected]}>
              {filter.label}
            </Text>
          </Pressable>
        );
      })}
    </ScrollView>
  );
}

// ------------------------------------------------------------ rows

export function ExpenseRow({
  expense,
  categoryName,
  onPress,
}: {
  expense: Expense;
  categoryName: string | null;
  onPress: () => void;
}) {
  const status = STATUS_PRESENTATION[expense.status];
  const amount = formatMoney(expense.amount, expense.currency);
  return (
    <Pressable
      onPress={onPress}
      accessibilityRole="button"
      accessibilityLabel={`${expense.description}, ${amount}, ${formatDate(expense.expenseDate)}, ${status.label}`}
      style={({ pressed }) => [styles.row, pressed && styles.pressed]}
    >
      <View style={styles.rowIcon}>
        <Ionicons name={categoryIcon(categoryName)} size={22} color={colors.brandPrimary} />
      </View>
      <View style={styles.rowText}>
        <Text style={styles.rowTitle} numberOfLines={1}>
          {expense.description}
        </Text>
        <Text style={styles.rowAmount}>{amount}</Text>
        <Text style={styles.rowDate}>{formatDate(expense.expenseDate)}</Text>
      </View>
      <Badge label={status.label} tone={status.tone} />
      <Ionicons name="chevron-forward" size={18} color={colors.textMuted} />
    </Pressable>
  );
}

// ------------------------------------------------------------ list

const EMPTY_COPY: Record<ExpenseFilter, string> = {
  all: "No expenses recorded yet.",
  pending: "No expenses are waiting for approval.",
  approved: "No approved expenses yet.",
  rejected: "No rejected expenses.",
};

/** Filtered expense list with loading / forbidden / error / empty states. */
export function ExpenseList({
  state,
  filter,
  categoryNames,
  onOpen,
  onRetry,
  emptyHint,
}: {
  state: ResourceState<Expense[]>;
  filter: ExpenseFilter;
  categoryNames: ReadonlyMap<string, string>;
  onOpen: (expense: Expense) => void;
  onRetry: () => void;
  emptyHint?: string;
}) {
  switch (state.status) {
    case "loading":
      return <LoadingState message="Loading expenses..." />;
    case "forbidden":
      return <Notice tone="warning" title="No access" message={state.message} />;
    case "error":
      return (
        <ErrorState title="Couldn't load expenses" message={state.message} onRetry={onRetry} />
      );
    case "ready": {
      const rows = state.data.filter((expense) => matchesFilter(expense.status, filter));
      if (rows.length === 0) {
        return (
          <EmptyState
            icon="receipt-outline"
            title={EMPTY_COPY[filter]}
            description={emptyHint ?? "Expenses you can access will appear here."}
          />
        );
      }
      return (
        <View style={styles.list}>
          {rows.map((expense, index) => (
            <View key={expense.id}>
              {index > 0 ? <View style={styles.divider} /> : null}
              <ExpenseRow
                expense={expense}
                categoryName={categoryNames.get(expense.categoryId) ?? null}
                onPress={() => onOpen(expense)}
              />
            </View>
          ))}
        </View>
      );
    }
  }
}

// ------------------------------------------------------------ detail rows

export function DetailRow({ label, value }: { label: string; value: ReactNode }) {
  return (
    <View style={styles.detailRow}>
      <Text style={styles.detailLabel}>{label}</Text>
      {typeof value === "string" ? (
        <Text style={styles.detailValue}>{value}</Text>
      ) : (
        <View style={styles.detailValueWrap}>{value}</View>
      )}
    </View>
  );
}

export function SectionTitle({ children }: { children: string }) {
  return (
    <Text style={styles.sectionTitle} accessibilityRole="header">
      {children}
    </Text>
  );
}

const styles = StyleSheet.create({
  chips: {
    gap: spacing.sm,
    paddingVertical: spacing.xs,
  },
  chip: {
    minHeight: 40,
    paddingHorizontal: spacing.lg,
    borderRadius: radius.pill,
    borderWidth: 1,
    borderColor: colors.border,
    backgroundColor: colors.surface,
    alignItems: "center",
    justifyContent: "center",
  },
  chipSelected: {
    backgroundColor: colors.brandPrimary,
    borderColor: colors.brandPrimary,
  },
  chipText: {
    ...typography.label,
    color: colors.textPrimary,
  },
  chipTextSelected: {
    color: colors.textOnBrand,
  },
  list: {
    backgroundColor: colors.surface,
    borderRadius: radius.lg,
    borderWidth: 1,
    borderColor: colors.border,
    paddingHorizontal: spacing.md,
  },
  divider: {
    height: StyleSheet.hairlineWidth,
    backgroundColor: colors.border,
  },
  row: {
    minHeight: 72,
    flexDirection: "row",
    alignItems: "center",
    gap: spacing.md,
    paddingVertical: spacing.md,
  },
  pressed: {
    opacity: 0.7,
  },
  rowIcon: {
    width: 40,
    height: 40,
    borderRadius: radius.md,
    backgroundColor: colors.brandPrimarySoft,
    alignItems: "center",
    justifyContent: "center",
  },
  rowText: {
    flex: 1,
    gap: 1,
  },
  rowTitle: {
    ...typography.bodyMedium,
    fontWeight: "700",
    color: colors.textPrimary,
  },
  rowAmount: {
    ...typography.caption,
    color: colors.textPrimary,
  },
  rowDate: {
    ...typography.caption,
    color: colors.textMuted,
  },
  detailRow: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "flex-start",
    gap: spacing.lg,
    paddingVertical: spacing.md,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: colors.border,
  },
  detailLabel: {
    ...typography.body,
    color: colors.textSecondary,
  },
  detailValue: {
    ...typography.bodyMedium,
    color: colors.textPrimary,
    flexShrink: 1,
    textAlign: "right",
  },
  detailValueWrap: {
    flexShrink: 1,
    alignItems: "flex-end",
  },
  sectionTitle: {
    ...typography.h2,
    color: colors.textPrimary,
  },
});
