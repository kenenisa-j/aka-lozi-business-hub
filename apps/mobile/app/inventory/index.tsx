import { useMemo } from "react";
import { StyleSheet, Text, View } from "react-native";
import { useRouter } from "expo-router";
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
import { summarizeStock } from "@/features/inventory/reports";
import {
  QuickAction,
  ScreenHeading,
  SectionHeader,
  StatCard,
  procurementStyles,
} from "@/features/procurement/components";
import { formatQuantity } from "@/features/procurement/presentation";
import { useFocusReload } from "@/features/procurement/state";
import { useMemberNames } from "@/features/procurement/hooks";
import { formatDateTime, formatMoney } from "@/lib/format";
import { colors, radius, spacing } from "@/theme";

/** Page 35 — Inventory Overview. All figures come from the item and movement records. */
export default function InventoryOverviewScreen() {
  const router = useRouter();
  const goBack = useSafeBack("/(tabs)/more");
  const { businessId, canManage } = useInventoryContext();
  const [reloadToken, reload] = useFocusReload();
  const items = useInventoryItems(businessId, reloadToken);
  const readyItems = items.status === "ready" ? items.data : null;
  const movements = useInventoryMovements(businessId, readyItems, reloadToken);
  const nameOf = useMemberNames(businessId, reloadToken);
  const summary = useMemo(() => (readyItems ? summarizeStock(readyItems) : null), [readyItems]);

  const addStock = () => {
    if (!readyItems || readyItems.length === 0) return;
    router.push("/inventory/items");
  };

  return (
    <ScreenContainer contentStyle={styles.content}>
      <BrandHeader onBack={goBack} />
      <ScreenHeading title="Inventory" subtitle="Stock on hand, movements and value" />

      <View style={styles.quickRow}>
        <QuickAction icon="cube-outline" label="Items" onPress={() => router.push("/inventory/items")} />
        {canManage ? (
          <QuickAction icon="add-circle-outline" label="Add stock" onPress={addStock} />
        ) : null}
        <QuickAction icon="swap-vertical-outline" label="Movements" onPress={() => router.push("/inventory/movements")} />
        <QuickAction icon="alert-circle-outline" label="Alerts" onPress={() => router.push("/inventory/alerts")} />
        <QuickAction icon="bar-chart-outline" label="Reports" onPress={() => router.push("/inventory/reports")} />
      </View>

      {items.status === "loading" ? (
        <LoadingState message="Loading inventory..." />
      ) : items.status === "error" ? (
        <ErrorState message={items.message} onRetry={reload} />
      ) : summary && readyItems ? (
        <>
          <View style={styles.stats}>
            <StatCard icon="cube-outline" label="Inventory items" value={String(summary.itemCount)} onPress={() => router.push("/inventory/items")} />
            <StatCard
              icon="layers-outline"
              label={summary.totalQuantity ? `Total stock (${summary.totalQuantity.unit})` : "Total stock"}
              value={summary.totalQuantity ? formatQuantity(summary.totalQuantity.value) : "Mixed units"}
              tone="gold"
            />
            <StatCard
              icon="close-circle-outline"
              label="Out of stock"
              value={String(summary.outOfStockCount)}
              tone="accent"
              onPress={() => router.push("/inventory/alerts")}
            />
            <StatCard
              icon="cash-outline"
              label="Stock value"
              value={formatMoney(summary.totalValue, "ETB")}
              tone="success"
              onPress={() => router.push("/inventory/reports")}
            />
          </View>
          <Text style={procurementStyles.muted}>
            Low-stock warnings need a minimum level per item. AKA LOZI doesn&apos;t store one yet, so
            only out-of-stock items are flagged.
          </Text>
          {items.savedAt ? (
            <Text style={procurementStyles.muted}>Showing data saved {formatDateTime(new Date(items.savedAt).toISOString())}</Text>
          ) : null}

          <SectionHeader
            title="Recent stock movements"
            actionLabel="See all"
            onAction={() => router.push("/inventory/movements")}
          />
          {readyItems.length === 0 ? (
            <EmptyState
              icon="cube-outline"
              title="No inventory items yet"
              description={canManage ? "Add the first item you keep in stock." : "Items will appear here once they are added."}
              actionLabel={canManage ? "Go to Items" : undefined}
              onAction={canManage ? () => router.push("/inventory/items") : undefined}
            />
          ) : movements.status === "loading" ? (
            <LoadingState message="Loading movements..." />
          ) : movements.status === "error" ? (
            <Text style={procurementStyles.muted}>{movements.message}</Text>
          ) : movements.data.length === 0 ? (
            <Text style={procurementStyles.muted}>No stock movements recorded yet.</Text>
          ) : (
            <View style={procurementStyles.list}>
              {movements.data.slice(0, 5).map((m) => (
                <MovementRow key={m.id} movement={m} recordedBy={nameOf(m.createdByUserId)} />
              ))}
            </View>
          )}
        </>
      ) : null}
    </ScreenContainer>
  );
}

const styles = StyleSheet.create({
  content: { gap: spacing.lg },
  quickRow: {
    flexDirection: "row",
    backgroundColor: colors.surface,
    borderRadius: radius.lg,
    borderWidth: 1,
    borderColor: colors.border,
    paddingVertical: spacing.sm,
  },
  stats: { flexDirection: "row", flexWrap: "wrap", gap: spacing.md },
});

