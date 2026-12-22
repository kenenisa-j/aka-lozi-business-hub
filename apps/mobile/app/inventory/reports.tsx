import { useMemo, useState } from "react";
import { StyleSheet, Text, View } from "react-native";
import {
  BrandHeader,
  ErrorState,
  Input,
  LoadingState,
  Notice,
  ScreenContainer,
  DateField,
} from "@/components/ui";
import { useSafeBack } from "@/hooks/use-safe-back";
import { useInventoryItems, useInventoryMovements } from "@/features/inventory/data";
import { useInventoryContext } from "@/features/inventory/components";
import {
  filterMovementsByDate,
  summarizeByCategory,
  summarizeMovements,
  summarizeStock,
} from "@/features/inventory/reports";
import {
  Chips,
  InfoRow,
  ScreenHeading,
  SectionHeader,
  StatCard,
  procurementStyles,
} from "@/features/procurement/components";
import { CategoryPicker } from "@/features/procurement/CategoryPicker";
import { categoryName } from "@/features/procurement/categories";
import { formatQuantity } from "@/features/procurement/presentation";
import { useFocusReload } from "@/features/procurement/state";
import { formatMoney } from "@/lib/format";
import { colors, spacing, typography } from "@/theme";

const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;

/**
 * Page 41 — Inventory Reports. AKA LOZI has no reports endpoint, so these
 * are totals worked out from the real item balances/values and stock
 * movements shown elsewhere. Nothing is estimated and there is no export.
 */
export default function InventoryReportsScreen() {
  const goBack = useSafeBack("/inventory");
  const { businessId } = useInventoryContext();
  const [reloadToken, reload] = useFocusReload();
  const items = useInventoryItems(businessId, reloadToken);
  const all = items.status === "ready" ? items.data : null;
  const movements = useInventoryMovements(businessId, all, reloadToken);
  const [category, setCategory] = useState<string>("all");
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");

  const dateError =
    (from && !ISO_DATE.test(from)) || (to && !ISO_DATE.test(to))
      ? "Use the format YYYY-MM-DD."
      : from && to && from > to
        ? "The start date is after the end date."
        : null;

  const scopedItems = useMemo(
    () => (all ? all.filter((i) => category === "all" || i.category === category) : []),
    [all, category],
  );
  const stock = useMemo(() => summarizeStock(scopedItems), [scopedItems]);
  const byCategory = useMemo(() => summarizeByCategory(scopedItems), [scopedItems]);
  const scopedMovements = useMemo(() => {
    if (movements.status !== "ready" || dateError) return [];
    const ids = new Set(scopedItems.map((i) => i.id));
    return filterMovementsByDate(
      movements.data.filter((m) => ids.has(m.inventoryItemId)),
      from,
      to,
    );
  }, [movements, scopedItems, from, to, dateError]);
  const flow = useMemo(() => summarizeMovements(scopedMovements), [scopedMovements]);

  return (
    <ScreenContainer contentStyle={styles.content}>
      <BrandHeader onBack={goBack} />
      <ScreenHeading title="Inventory Reports" subtitle="Totals from your real stock records" />

      <CategoryPicker includeAll value={category} onChange={setCategory} />

      {items.status === "loading" ? (
        <LoadingState message="Building report..." />
      ) : items.status === "error" ? (
        <ErrorState message={items.message} onRetry={reload} />
      ) : (
        <>
          <SectionHeader title="Current stock" />
          <View style={styles.stats}>
            <StatCard icon="cube-outline" label="Items" value={String(stock.itemCount)} />
            <StatCard icon="cash-outline" label="Stock value" value={formatMoney(stock.totalValue, "ETB")} tone="success" />
            <StatCard icon="close-circle-outline" label="Out of stock" value={String(stock.outOfStockCount)} tone="accent" />
            <StatCard
              icon="layers-outline"
              label={stock.totalQuantity ? `Total (${stock.totalQuantity.unit})` : "Total quantity"}
              value={stock.totalQuantity ? formatQuantity(stock.totalQuantity.value) : "Mixed units"}
              tone="gold"
            />
          </View>

          {byCategory.length > 0 ? (
            <View style={procurementStyles.card}>
              <Text style={styles.cardTitle}>Value by category</Text>
              {byCategory.map((row) => (
                <InfoRow
                  key={row.category}
                  label={`${categoryName(row.category)} (${row.itemCount})`}
                  value={formatMoney(row.value, "ETB")}
                />
              ))}
            </View>
          ) : null}

          <SectionHeader title="Stock movements" />
          <View style={procurementStyles.card}>
            <View style={styles.dates}>
              <View style={styles.flex}>
                <DateField label="From" value={from} onChange={setFrom} optional maximumDate={new Date()} />
              </View>
              <View style={styles.flex}>
                <DateField label="To" value={to} onChange={setTo} optional maximumDate={new Date()} />
              </View>
            </View>
            {dateError ? <Text style={styles.error}>{dateError}</Text> : null}
          </View>

          {movements.status === "loading" ? (
            <LoadingState message="Loading movements..." />
          ) : movements.status === "error" ? (
            <ErrorState message={movements.message} onRetry={reload} />
          ) : (
            <View style={procurementStyles.card}>
              <InfoRow label="Stock received (entries)" value={String(flow.receivedCount)} />
              <InfoRow label="Value received" value={formatMoney(flow.receivedValue, "ETB")} />
              <InfoRow label="Stock used or issued (entries)" value={String(flow.usedCount)} />
              <InfoRow label="Value used" value={formatMoney(flow.usedValue, "ETB")} />
              <InfoRow label="Adjustments (entries)" value={String(flow.adjustedCount)} />
              <Text style={procurementStyles.muted}>
                Based on the latest 100 movements of each item. Values appear only where a cost was
                recorded.
              </Text>
            </View>
          )}

          <Notice
            tone="info"
            message="Downloading or exporting reports isn't available yet."
          />
        </>
      )}
    </ScreenContainer>
  );
}

const styles = StyleSheet.create({
  content: { gap: spacing.lg },
  flex: { flex: 1 },
  stats: { flexDirection: "row", flexWrap: "wrap", gap: spacing.md },
  dates: { flexDirection: "row", gap: spacing.md },
  cardTitle: { ...typography.bodyMedium, fontWeight: "600", color: colors.textPrimary },
  error: { ...typography.caption, color: colors.danger },
});
