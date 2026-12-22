import { useMemo, useState } from "react";
import { StyleSheet, Text, View } from "react-native";
import { useLocalSearchParams } from "expo-router";
import {
  BrandHeader,
  EmptyState,
  ErrorState,
  LoadingState,
  ScreenContainer,
} from "@/components/ui";
import { useSafeBack } from "@/hooks/use-safe-back";
import { useInventoryItems, useInventoryMovements } from "@/features/inventory/data";
import { MovementRow, useInventoryContext } from "@/features/inventory/components";
import { movementGroup, type MovementGroup } from "@/features/inventory/presentation";
import { Chips, ScreenHeading, procurementStyles } from "@/features/procurement/components";
import { useMemberNames } from "@/features/procurement/hooks";
import { useFocusReload } from "@/features/procurement/state";
import { spacing } from "@/theme";

type Filter = "all" | MovementGroup;
const FILTERS = [
  { id: "all", label: "All" },
  { id: "received", label: "Stock received" },
  { id: "used", label: "Used / issued" },
  { id: "adjusted", label: "Adjustments" },
  { id: "other", label: "Other" },
] as const;

/** Page 39 — Stock Movements. Read-only: history can't be edited. */
export default function StockMovementsScreen() {
  const goBack = useSafeBack("/inventory");
  const { itemId } = useLocalSearchParams<{ itemId?: string }>();
  const { businessId } = useInventoryContext();
  const [reloadToken, reload] = useFocusReload();
  const items = useInventoryItems(businessId, reloadToken);
  const scoped = useMemo(() => {
    if (items.status !== "ready") return null;
    return itemId ? items.data.filter((i) => i.id === itemId) : items.data;
  }, [items, itemId]);
  const movements = useInventoryMovements(businessId, scoped, reloadToken);
  const nameOf = useMemberNames(businessId, reloadToken);
  const [filter, setFilter] = useState<Filter>("all");

  const rows =
    movements.status === "ready"
      ? movements.data.filter((m) => filter === "all" || movementGroup(m.movementType) === filter)
      : [];
  const itemName = itemId && scoped?.[0] ? scoped[0].name : null;

  return (
    <ScreenContainer contentStyle={styles.content}>
      <BrandHeader onBack={goBack} />
      <ScreenHeading
        title="Stock Movements"
        subtitle={itemName ? itemName : "Every change to stock, newest first"}
      />
      <Chips<Filter> options={FILTERS} value={filter} onChange={setFilter} />

      {items.status === "error" ? (
        <ErrorState message={items.message} onRetry={reload} />
      ) : items.status === "loading" || movements.status === "loading" ? (
        <LoadingState message="Loading movements..." />
      ) : movements.status === "error" ? (
        <ErrorState message={movements.message} onRetry={reload} />
      ) : rows.length === 0 ? (
        <EmptyState
          icon="swap-vertical-outline"
          title="No movements"
          description={filter === "all" ? "No stock has moved yet." : "Nothing matches this filter."}
        />
      ) : (
        <>
          <View style={procurementStyles.list}>
            {rows.map((m) => (
              <MovementRow key={m.id} movement={m} recordedBy={nameOf(m.createdByUserId)} showItem={!itemId} />
            ))}
          </View>
          <Text style={procurementStyles.muted}>
            Showing the latest 100 movements per item. Movements can&apos;t be edited; mistakes are
            fixed with a new adjustment.
          </Text>
        </>
      )}
    </ScreenContainer>
  );
}

const styles = StyleSheet.create({
  content: { gap: spacing.lg },
});
