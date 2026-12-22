import { useState } from "react";
import { StyleSheet, Text, View } from "react-native";
import { Button, Input } from "@/components/ui";
import { Chips } from "@/features/procurement/components";
import { describeCategoryError, useItemCategories } from "@/features/procurement/categories";
import { colors, spacing, typography } from "@/theme";

const ADD = "__add__";

/**
 * Pick an item category. Partners and managers can add a new one on the spot,
 * so the list is never fixed.
 */
export function CategoryPicker({
  value,
  onChange,
  includeAll = false,
}: {
  value: string;
  onChange: (key: string) => void;
  /** Adds an "All categories" choice (value "all") for filters. */
  includeAll?: boolean;
}) {
  const categories = useItemCategories();
  const [adding, setAdding] = useState(false);
  const [name, setName] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const options = [
    ...(includeAll ? [{ id: "all", label: "All categories" }] : []),
    ...categories.active.map((c) => ({ id: c.key, label: c.name })),
    // A saved item may use a category that has since been hidden.
    ...(value !== "all" && !categories.active.some((c) => c.key === value)
      ? [{ id: value, label: categories.labelOf(value) }]
      : []),
    ...(categories.canManage && !includeAll ? [{ id: ADD, label: "+ New category" }] : []),
  ];

  const save = async () => {
    const trimmed = name.trim();
    if (!trimmed) {
      setError("Type a name for the category.");
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const key = await categories.add(trimmed);
      setName("");
      setAdding(false);
      onChange(key);
    } catch (caught) {
      setError(describeCategoryError(caught));
    } finally {
      setBusy(false);
    }
  };

  return (
    <View style={styles.wrap}>
      <Chips<string>
        options={options}
        value={adding ? ADD : value}
        onChange={(id) => {
          if (id === ADD) {
            setAdding((current) => !current);
            return;
          }
          setAdding(false);
          onChange(id);
        }}
      />
      {adding ? (
        <View style={styles.add}>
          <Input
            label="New category name"
            value={name}
            onChangeText={setName}
            placeholder="e.g. Cooking oil"
            maxLength={60}
            errorText={error ?? undefined}
          />
          <Button label="Add category" onPress={() => void save()} loading={busy} disabled={busy} />
          <Text style={styles.hint}>Everyone in the business will be able to use it.</Text>
        </View>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: { gap: spacing.sm },
  add: { gap: spacing.sm },
  hint: { ...typography.caption, color: colors.textMuted },
});
