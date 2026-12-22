import { useMemo, useState } from "react";
import { StyleSheet, View } from "react-native";
import { useRouter } from "expo-router";
import {
  BrandHeader,
  EmptyState,
  ErrorState,
  LoadingState,
  Notice,
  ScreenContainer,
} from "@/components/ui";
import { useSafeBack } from "@/hooks/use-safe-back";
import { useInventoryItems } from "@/features/inventory/data";
import { ItemRow, useInventoryContext } from "@/features/inventory/components";
import { stockStatus } from "@/features/inventory/presentation";
import { Chips, ScreenHeading, procurementStyles } from "@/features/procurement/components";
import { CategoryPicker } from "@/features/procurement/CategoryPicker";
import { useFocusReload } from "@/features/procurement/state";
import { spacing } from "@/theme";

/**
 * Page 40 — Low Stock Alerts.
 * AKA LOZI doesn't store a minimum stock level for items, so no "low stock"
 * threshold exists to compare against and none is invented here. The only
 * real alert is an item whose recorded stock has run out.
 */
export default function StockAlertsScreen() {
  const router = useRouter();
  const goBack = useSafeBack("/inventory");
  const { businessId } = useInventoryContext();
  const [reloadToken, reload] = useFocusReload();
  const items = useInventoryItems(businessId, reloadToken);
  const [category, setCategory] = useState<string>("all");

  const out = useMemo(
    () =>
      items.status === "ready"
        ? items.data
            .filter((i) => stockStatus(i) === "out_of_stock" && i.isActive)
            .filter((i) => category === "all" || i.category === category)
            .sort((a, b) => a.name.localeCompare(b.name))
        : [],
    [items, category],
  );

  return (
    <ScreenContainer contentStyle={styles.content}>
      <BrandHeader onBack={goBack} />
      <ScreenHeading title="Stock Alerts" subtitle="Items that have run out" />
      <Notice
        tone="info"
        title="Minimum levels aren't available yet"
        message="Low-stock warnings need a minimum level for each item, and AKA LOZI doesn't store one. Until it does, only items with no stock left are flagged."
      />
      <CategoryPicker includeAll value={category} onChange={setCategory} />

      {items.status === "loading" ? (
        <LoadingState message="Checking stock..." />
      ) : items.status === "error" ? (
        <ErrorState message={items.message} onRetry={reload} />
      ) : out.length === 0 ? (
        <EmptyState
          icon="checkmark-circle-outline"
          title="Nothing has run out"
          description="Every active item has stock on hand."
        />
      ) : (
        <View style={procurementStyles.list}>
          {out.map((item) => (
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

const styles = StyleSheet.create({
  content: { gap: spacing.lg },
});
