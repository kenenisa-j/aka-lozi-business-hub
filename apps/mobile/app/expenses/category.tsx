import { useMemo, useState } from "react";
import { Pressable, StyleSheet, Text, TextInput, View } from "react-native";
import { useRouter } from "expo-router";
import { Ionicons } from "@expo/vector-icons";
import {
  Button,
  EmptyState,
  ErrorState,
  LoadingState,
  Notice,
  ScreenContainer,
} from "@/components/ui";
import { useBusinessResource } from "@/features/dashboard/use-business-resource";
import { ExpenseScreenHeader } from "@/features/expenses/components";
import { expenseDraftStore, useExpenseDraft } from "@/features/expenses/draft-store";
import { businessPath } from "@/features/expenses/expenses-api";
import { parseCategoryList } from "@/features/expenses/parsers";
import { categoryIcon } from "@/features/expenses/presentation";
import { useExpenseContext } from "@/features/expenses/use-expense-data";
import { colors, radius, spacing, typography } from "@/theme";

/**
 * Section 3 · Page 11 — Category Selection.
 * Data: GET expense-categories. Only active categories can be used (the API
 * rejects inactive ones), and IDs always come from the server.
 */
export default function CategorySelectionScreen() {
  const router = useRouter();
  const draft = useExpenseDraft();
  const { businessId } = useExpenseContext();
  const [reloadToken, setReloadToken] = useState(0);
  const [query, setQuery] = useState("");
  const [pickedId, setPickedId] = useState<string | null>(draft?.category?.id ?? null);
  const categories = useBusinessResource(
    businessId ? businessPath(businessId, "expense-categories") : null,
    parseCategoryList,
    reloadToken,
  );

  const goBack = () => (router.canGoBack() ? router.back() : router.replace("/expenses/new"));

  const active = useMemo(
    () =>
      categories.state.status === "ready"
        ? categories.state.data.filter((category) => category.isActive)
        : [],
    [categories.state],
  );
  const visible = useMemo(() => {
    const needle = query.trim().toLowerCase();
    return needle
      ? active.filter((category) => category.name.toLowerCase().includes(needle))
      : active;
  }, [active, query]);
  const picked = active.find((category) => category.id === pickedId) ?? null;

  const confirm = () => {
    if (!picked) return;
    expenseDraftStore.setCategory({ id: picked.id, name: picked.name });
    goBack();
  };

  return (
    <ScreenContainer keyboardAware contentStyle={styles.content}>
      <ExpenseScreenHeader onBack={goBack} />
      <Text style={styles.title} accessibilityRole="header">
        Select Category
      </Text>

      {!draft ? (
        <Notice tone="warning" message="No expense in progress. Go back and start a new expense." />
      ) : null}

      <View style={styles.search}>
        <Ionicons name="search" size={18} color={colors.textMuted} />
        <TextInput
          value={query}
          onChangeText={setQuery}
          placeholder="Search categories..."
          placeholderTextColor={colors.textMuted}
          accessibilityLabel="Search categories"
          autoCorrect={false}
          style={styles.searchInput}
        />
      </View>

      {categories.state.status === "loading" ? (
        <LoadingState message="Loading categories..." />
      ) : categories.state.status === "forbidden" ? (
        <Notice tone="warning" title="No access" message={categories.state.message} />
      ) : categories.state.status === "error" ? (
        <ErrorState
          title="Couldn't load categories"
          message={categories.state.message}
          onRetry={() => setReloadToken((token) => token + 1)}
        />
      ) : active.length === 0 ? (
        <EmptyState
          icon="pricetags-outline"
          title="No expense categories yet"
          description="A partner must create expense categories for this business before expenses can be recorded. Category setup isn't available in the mobile app yet."
        />
      ) : visible.length === 0 ? (
        <Text style={styles.noMatch}>No categories match “{query.trim()}”.</Text>
      ) : (
        <View style={styles.list} accessibilityRole="radiogroup">
          {visible.map((category) => {
            const selected = category.id === pickedId;
            return (
              <Pressable
                key={category.id}
                onPress={() => setPickedId(category.id)}
                accessibilityRole="radio"
                accessibilityState={{ checked: selected, selected }}
                accessibilityLabel={category.name}
                style={({ pressed }) => [
                  styles.row,
                  selected && styles.rowSelected,
                  pressed && styles.pressed,
                ]}
              >
                <Ionicons
                  name={categoryIcon(category.name)}
                  size={22}
                  color={colors.brandPrimary}
                />
                <View style={styles.rowText}>
                  <Text style={styles.rowTitle}>{category.name}</Text>
                  {category.description ? (
                    <Text style={styles.rowHint} numberOfLines={1}>
                      {category.description}
                    </Text>
                  ) : null}
                </View>
                <View style={[styles.radio, selected && styles.radioSelected]}>
                  {selected ? <View style={styles.radioDot} /> : null}
                </View>
              </Pressable>
            );
          })}
        </View>
      )}

      <Button
        label="Select Category"
        onPress={confirm}
        disabled={!picked || !draft}
        style={styles.primary}
      />
    </ScreenContainer>
  );
}

const styles = StyleSheet.create({
  content: {
    gap: spacing.lg,
  },
  title: {
    ...typography.display,
    color: colors.textPrimary,
  },
  search: {
    minHeight: 48,
    flexDirection: "row",
    alignItems: "center",
    gap: spacing.sm,
    paddingHorizontal: spacing.md,
    borderRadius: radius.md,
    borderWidth: 1,
    borderColor: colors.border,
    backgroundColor: colors.surface,
  },
  searchInput: {
    flex: 1,
    ...typography.body,
    color: colors.textPrimary,
    minHeight: 46,
  },
  list: {
    gap: 2,
  },
  row: {
    minHeight: 56,
    flexDirection: "row",
    alignItems: "center",
    gap: spacing.md,
    paddingHorizontal: spacing.sm,
    paddingVertical: spacing.sm,
    borderRadius: radius.md,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: colors.border,
  },
  rowSelected: {
    backgroundColor: colors.brandPrimarySoft,
  },
  pressed: {
    opacity: 0.7,
  },
  rowText: {
    flex: 1,
  },
  rowTitle: {
    ...typography.bodyMedium,
    color: colors.textPrimary,
  },
  rowHint: {
    ...typography.caption,
    color: colors.textMuted,
  },
  radio: {
    width: 22,
    height: 22,
    borderRadius: 11,
    borderWidth: 2,
    borderColor: colors.borderStrong,
    alignItems: "center",
    justifyContent: "center",
  },
  radioSelected: {
    borderColor: colors.brandPrimary,
  },
  radioDot: {
    width: 10,
    height: 10,
    borderRadius: 5,
    backgroundColor: colors.brandPrimary,
  },
  noMatch: {
    ...typography.body,
    color: colors.textSecondary,
    textAlign: "center",
  },
  primary: {
    minHeight: 52,
  },
});
