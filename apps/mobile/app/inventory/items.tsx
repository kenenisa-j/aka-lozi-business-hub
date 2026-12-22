import { useMemo, useRef, useState } from "react";
import { Alert, StyleSheet, Text, TextInput, View } from "react-native";
import { useRouter } from "expo-router";
import { Ionicons } from "@expo/vector-icons";
import {
  BrandHeader,
  Button,
  EmptyState,
  ErrorState,
  Input,
  LoadingState,
  Notice,
  ScreenContainer,
} from "@/components/ui";
import { useSafeBack } from "@/hooks/use-safe-back";
import { inventoryPaths, useInventoryItems } from "@/features/inventory/data";
import { ItemRow, useInventoryContext } from "@/features/inventory/components";
import { stockStatus } from "@/features/inventory/presentation";
import { generateItemCode } from "@/features/inventory/item-code";
import { ApiClientError } from "@/services/api-client";
import type { AuthorizedRequest } from "@/features/expenses/expenses-api";
import { describeProcurementError, sendOrQueue } from "@/features/procurement/api";
import { Chips, ScreenHeading, procurementStyles } from "@/features/procurement/components";
import { CategoryPicker } from "@/features/procurement/CategoryPicker";
import { useFocusReload } from "@/features/procurement/state";
import { colors, radius, spacing, typography } from "@/theme";

type Filter = "all" | "in_stock" | "out_of_stock";
const FILTERS = [
  { id: "all", label: "All" },
  { id: "in_stock", label: "In stock" },
  { id: "out_of_stock", label: "Out of stock" },
] as const;

/** Page 36 — Inventory Items. */
export default function InventoryItemsScreen() {
  const router = useRouter();
  const goBack = useSafeBack("/inventory");
  const { businessId, canManage, request } = useInventoryContext();
  const [reloadToken, reload] = useFocusReload();
  const items = useInventoryItems(businessId, reloadToken);
  const [query, setQuery] = useState("");
  const [filter, setFilter] = useState<Filter>("all");
  const [category, setCategory] = useState<string>("all");
  const [adding, setAdding] = useState(false);

  const rows = useMemo(() => {
    if (items.status !== "ready") return [];
    const q = query.trim().toLowerCase();
    return items.data.filter((i) => {
      if (category !== "all" && i.category !== category) return false;
      const status = stockStatus(i);
      if (filter === "in_stock" && status !== "in_stock") return false;
      if (filter === "out_of_stock" && status !== "out_of_stock") return false;
      return !q || i.name.toLowerCase().includes(q) || i.itemCode.toLowerCase().includes(q);
    });
  }, [items, query, filter, category]);

  return (
    <ScreenContainer contentStyle={styles.content}>
      <BrandHeader onBack={goBack} />
      <ScreenHeading title="Inventory Items" subtitle="What AKA LOZI keeps in stock" />

      <View style={styles.search}>
        <Ionicons name="search" size={18} color={colors.textMuted} />
        <TextInput
          value={query}
          onChangeText={setQuery}
          placeholder="Search by name or code"
          placeholderTextColor={colors.textMuted}
          style={styles.searchInput}
          accessibilityLabel="Search inventory items"
        />
      </View>
      <Chips<Filter> options={FILTERS} value={filter} onChange={setFilter} />
      <CategoryPicker includeAll value={category} onChange={setCategory} />

      {canManage && !adding ? (
        <Button label="+ Add Item" variant="outline" onPress={() => setAdding(true)} />
      ) : null}
      {adding && businessId ? (
        <AddItemForm
          businessId={businessId}
          request={request}
          onCancel={() => setAdding(false)}
          onCreated={() => {
            setAdding(false);
            reload();
          }}
        />
      ) : null}

      {items.status === "loading" ? (
        <LoadingState message="Loading items..." />
      ) : items.status === "error" ? (
        <ErrorState message={items.message} onRetry={reload} />
      ) : rows.length === 0 ? (
        <EmptyState
          icon="cube-outline"
          title={items.data.length === 0 ? "No inventory items yet" : "No matching items"}
          description={
            items.data.length === 0
              ? canManage
                ? "Add the first item you keep in stock."
                : "Items will appear here once they are added."
              : "Try another search or filter."
          }
        />
      ) : (
        <View style={procurementStyles.list}>
          {rows.map((item) => (
            <ItemRow
              key={item.id}
              item={item}
              onPress={() =>
                router.push({ pathname: "/inventory/item/[itemId]", params: { itemId: item.id } })
              }
            />
          ))}
        </View>
      )}
    </ScreenContainer>
  );
}

function AddItemForm({
  onCancel,
  onCreated,
  businessId,
  request,
}: {
  onCancel: () => void;
  onCreated: () => void;
  businessId: string;
  request: AuthorizedRequest;
}) {
  const [name, setName] = useState("");
  const [unit, setUnit] = useState("");
  const [category, setCategory] = useState("peanuts");
  const [errors, setErrors] = useState<{ name?: string; unit?: string }>({});
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const busyRef = useRef(false);

  const save = async () => {
    const found: typeof errors = {};
    if (!name.trim()) found.name = "Enter the item name.";
    if (!unit.trim()) found.unit = "Enter a unit, e.g. kg or pcs.";
    setErrors(found);
    if (Object.keys(found).length > 0 || busyRef.current) return;
    busyRef.current = true;
    setBusy(true);
    setError(null);
    try {
      // The app makes the item code. If it happens to clash, make another.
      for (let attempt = 0; ; attempt += 1) {
        try {
          const outcome = await sendOrQueue(
            request,
            {
              businessId,
              method: "POST",
              path: inventoryPaths.items(businessId),
              body: {
                itemCode: generateItemCode(),
                name: name.trim(),
                category,
                baseUnit: unit.trim(),
              },
              idempotencyKey: null,
              tag: "inventory.item",
              refId: null,
            },
            { title: "New inventory item", subtitle: name.trim() },
          );
          if (outcome.kind === "queued") {
            Alert.alert("Saved on this phone", "The item will be added as soon as you're back online.");
          }
          onCreated();
          return;
        } catch (caught) {
          const clash = caught instanceof ApiClientError && caught.status === 409 && /code/i.test(caught.message);
          if (!clash || attempt >= 2) throw caught;
        }
      }
    } catch (caught) {
      setError(describeProcurementError(caught));
    } finally {
      busyRef.current = false;
      setBusy(false);
    }
  };

  return (
    <View style={procurementStyles.card}>
      <Text style={styles.formTitle}>New inventory item</Text>
      <Input label="Name" value={name} onChangeText={setName} maxLength={300} errorText={errors.name} />
      <Input label="Unit of measure" value={unit} onChangeText={setUnit} placeholder="kg, pcs, litres" maxLength={32} errorText={errors.unit} helperText="Can't be changed once stock has been recorded." />
      <Text style={styles.label}>Category</Text>
      <CategoryPicker value={category} onChange={setCategory} />
      <Text style={styles.label}>The item code is made for you automatically.</Text>
      {error ? <Notice tone="error" message={error} /> : null}
      <View style={styles.actions}>
        <View style={styles.flex}>
          <Button label="Cancel" variant="ghost" onPress={onCancel} disabled={busy} />
        </View>
        <View style={styles.flex}>
          <Button label="Save Item" onPress={() => void save()} loading={busy} disabled={busy} />
        </View>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  content: { gap: spacing.lg },
  flex: { flex: 1 },
  search: {
    flexDirection: "row",
    alignItems: "center",
    gap: spacing.sm,
    paddingHorizontal: spacing.md,
    borderRadius: radius.lg,
    borderWidth: 1,
    borderColor: colors.border,
    backgroundColor: colors.surface,
  },
  searchInput: { ...typography.body, color: colors.textPrimary, flex: 1, paddingVertical: spacing.sm },
  formTitle: { ...typography.h3, color: colors.textPrimary },
  label: { ...typography.label, color: colors.textSecondary },
  actions: { flexDirection: "row", gap: spacing.md },
});
