import { useMemo } from "react";
import { StyleSheet, Text, View } from "react-native";
import { useLocalSearchParams, useRouter } from "expo-router";
import {
  Badge,
  BrandHeader,
  Button,
  EmptyState,
  ErrorState,
  LoadingState,
  ScreenContainer,
} from "@/components/ui";
import { useSafeBack } from "@/hooks/use-safe-back";
import { useBusinessResource } from "@/features/dashboard/use-business-resource";
import { inventoryPaths } from "@/features/inventory/data";
import { MovementRow, useInventoryContext } from "@/features/inventory/components";
import type { MovementWithItem } from "@/features/inventory/model";
import { parseInventoryItemDetails, parseStockMovements } from "@/features/inventory/parsers";
import { STOCK_STATUS_PRESENTATION, stockStatus } from "@/features/inventory/presentation";
import { InfoRow, ScreenHeading, SectionHeader, procurementStyles } from "@/features/procurement/components";
import { useMemberNames } from "@/features/procurement/hooks";
import { formatQuantity } from "@/features/procurement/presentation";
import { categoryName } from "@/features/procurement/categories";
import { useFocusReload } from "@/features/procurement/state";
import { formatMoney } from "@/lib/format";
import { colors, radius, spacing, typography } from "@/theme";

/** Page 37 — Item Details. */
export default function InventoryItemDetailsScreen() {
  const router = useRouter();
  const goBack = useSafeBack("/inventory/items");
  const { itemId } = useLocalSearchParams<{ itemId: string }>();
  const { businessId, canManage } = useInventoryContext();
  const [reloadToken, reload] = useFocusReload();
  const nameOf = useMemberNames(businessId, reloadToken);

  const item = useBusinessResource(
    businessId && itemId ? inventoryPaths.item(businessId, itemId) : null,
    parseInventoryItemDetails,
    reloadToken,
  );
  const movements = useBusinessResource(
    businessId && itemId ? inventoryPaths.movements(businessId, itemId, 10) : null,
    parseStockMovements,
    reloadToken,
  );

  const rows: MovementWithItem[] = useMemo(() => {
    if (item.state.status !== "ready" || movements.state.status !== "ready") return [];
    const { name, itemCode } = item.state.data;
    return movements.state.data.movements.map((m) => ({ ...m, itemName: name, itemCode }));
  }, [item.state, movements.state]);

  if (item.state.status === "loading") {
    return (
      <ScreenContainer>
        <BrandHeader onBack={goBack} />
        <LoadingState message="Loading item..." />
      </ScreenContainer>
    );
  }
  if (item.state.status !== "ready") {
    return (
      <ScreenContainer>
        <BrandHeader onBack={goBack} />
        {item.state.status === "forbidden" ? (
          <EmptyState icon="lock-closed-outline" title="Access restricted" description={item.state.message} />
        ) : (
          <ErrorState message={item.state.message} onRetry={reload} />
        )}
      </ScreenContainer>
    );
  }

  const data = item.state.data;
  const status = STOCK_STATUS_PRESENTATION[stockStatus(data)];
  const unitCost =
    /^0+(\.0+)?$/.test(data.currentBalance) ? null : averageCost(data.totalValuedCost, data.currentBalance);

  return (
    <ScreenContainer contentStyle={styles.content}>
      <BrandHeader onBack={goBack} />
      <ScreenHeading title={data.name} subtitle={`${data.itemCode} · ${categoryName(data.category)}`} />

      <View style={styles.hero}>
        <Text style={styles.heroLabel}>Current stock</Text>
        <Text style={styles.heroQty}>
          {formatQuantity(data.currentBalance)} {data.baseUnit}
        </Text>
        <Badge label={status.label} tone={status.tone} />
      </View>

      <View style={procurementStyles.card}>
        <InfoRow label="Unit of measure" value={data.baseUnit} />
        <InfoRow label="Category" value={categoryName(data.category)} />
        <InfoRow label="Stock value" value={formatMoney(data.totalValuedCost, "ETB")} />
        {unitCost ? <InfoRow label="Average cost per unit" value={formatMoney(unitCost, "ETB")} /> : null}
        <InfoRow label="Movements recorded" value={String(data.movementCount)} />
        {!data.isActive ? <InfoRow label="Status" value="Inactive" /> : null}
        {data.description ? <InfoRow label="Description" value={data.description} /> : null}
      </View>

      <View style={styles.actions}>
        {canManage && data.isActive ? (
          <View style={styles.flex}>
            <Button
              label="Add / Use Stock"
              onPress={() =>
                router.push({ pathname: "/inventory/stock/[itemId]", params: { itemId: data.id } })
              }
            />
          </View>
        ) : null}
        <View style={styles.flex}>
          <Button
            label="All Movements"
            variant="outline"
            onPress={() => router.push({ pathname: "/inventory/movements", params: { itemId: data.id } })}
          />
        </View>
      </View>

      <SectionHeader title="Recent movements" />
      {movements.state.status === "loading" ? (
        <LoadingState message="Loading movements..." />
      ) : rows.length === 0 ? (
        <Text style={procurementStyles.muted}>No stock movements recorded for this item yet.</Text>
      ) : (
        <View style={procurementStyles.list}>
          {rows.map((m) => (
            <MovementRow key={m.id} movement={m} showItem={false} recordedBy={nameOf(m.createdByUserId)} />
          ))}
        </View>
      )}
      <Text style={procurementStyles.muted}>
        Stock bought from suppliers is added when a founder records the delivery in Procurement,
        not here.
      </Text>
    </ScreenContainer>
  );
}

/** value ÷ quantity, rounded to cents (exact integer math). */
function averageCost(value: string, quantity: string): string | null {
  const [vw = "0", vf = ""] = value.split(".");
  const [qw = "0", qf = ""] = quantity.split(".");
  const valueCents = BigInt(vw) * BigInt(100) + BigInt(vf.padEnd(2, "0").slice(0, 2) || "0");
  const qtyMilli = BigInt(qw) * BigInt(1000) + BigInt(qf.padEnd(3, "0").slice(0, 3) || "0");
  if (qtyMilli <= BigInt(0)) return null;
  const cents = (valueCents * BigInt(1000) * BigInt(2) + qtyMilli) / (qtyMilli * BigInt(2));
  const whole = cents / BigInt(100);
  return `${whole.toString()}.${(cents % BigInt(100)).toString().padStart(2, "0")}`;
}

const styles = StyleSheet.create({
  content: { gap: spacing.lg },
  flex: { flex: 1 },
  actions: { flexDirection: "row", gap: spacing.md },
  hero: {
    alignItems: "center",
    gap: spacing.xs,
    padding: spacing.lg,
    borderRadius: radius.lg,
    backgroundColor: colors.brandPrimary,
  },
  heroLabel: { ...typography.label, color: colors.textOnBrandSoft },
  heroQty: { ...typography.display, color: colors.textOnBrand },
});
