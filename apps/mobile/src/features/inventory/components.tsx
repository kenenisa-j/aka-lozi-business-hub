import { Pressable, StyleSheet, Text, View } from "react-native";
import { Ionicons } from "@expo/vector-icons";
import { Badge } from "@/components/ui";
import type { InventoryItemDetails, MovementWithItem } from "@/features/inventory/model";
import {
  STOCK_STATUS_PRESENTATION,
  formatSignedQuantity,
  movementLabel,
  stockStatus,
} from "@/features/inventory/presentation";
import { formatQuantity } from "@/features/procurement/presentation";
import { categoryIcon, categoryName } from "@/features/procurement/categories";
import { formatDateTime, formatMoney } from "@/lib/format";
import { useAuth } from "@/features/auth/AuthProvider";
import { colors, radius, shadows, spacing, typography } from "@/theme";

export function useInventoryContext() {
  const { activeMembership, authorizedRequest, state } = useAuth();
  const role = activeMembership?.role ?? null;
  return {
    businessId: activeMembership?.businessId ?? null,
    userId: state.status === "signedIn" ? state.account.user.id : null,
    role,
    request: authorizedRequest,
    /** inventory.manage: partners and managers. */
    canManage: role === "partner" || role === "manager",
  };
}

export function ItemRow({ item, onPress }: { item: InventoryItemDetails; onPress: () => void }) {
  const status = STOCK_STATUS_PRESENTATION[stockStatus(item)];
  return (
    <Pressable
      onPress={onPress}
      accessibilityRole="button"
      style={({ pressed }) => [styles.row, pressed && styles.pressed]}
    >
      <View style={styles.rowIcon}>
        <Ionicons
          name={categoryIcon(item.category) as keyof typeof Ionicons.glyphMap}
          size={20}
          color={colors.brandPrimary}
        />
      </View>
      <View style={styles.flex}>
        <Text style={styles.rowTitle} numberOfLines={1}>
          {item.name}
        </Text>
        <Text style={styles.rowMeta} numberOfLines={1}>
          {item.itemCode} · {categoryName(item.category)}
        </Text>
      </View>
      <View style={styles.right}>
        <Text style={styles.qty}>
          {formatQuantity(item.currentBalance)} {item.baseUnit}
        </Text>
        <Badge label={status.label} tone={status.tone} />
      </View>
    </Pressable>
  );
}

export function MovementRow({
  movement,
  recordedBy,
  showItem = true,
}: {
  movement: MovementWithItem;
  recordedBy?: string;
  showItem?: boolean;
}) {
  const negative = movement.quantityDelta.startsWith("-");
  return (
    <View style={styles.movement}>
      <View style={[styles.moveIcon, negative ? styles.moveOut : styles.moveIn]}>
        <Ionicons
          name={negative ? "arrow-up" : "arrow-down"}
          size={16}
          color={negative ? colors.danger : colors.success}
        />
      </View>
      <View style={styles.flex}>
        <Text style={styles.rowTitle} numberOfLines={1}>
          {movementLabel(movement.movementType)}
          {showItem ? ` · ${movement.itemName}` : ""}
        </Text>
        <Text style={styles.rowMeta}>
          {formatDateTime(movement.createdAt)}
          {recordedBy ? ` · ${recordedBy}` : ""}
        </Text>
        {movement.balanceBefore !== null && movement.balanceAfter !== null ? (
          <Text style={styles.rowMeta}>
            {formatQuantity(movement.balanceBefore)} → {formatQuantity(movement.balanceAfter)}{" "}
            {movement.unit}
          </Text>
        ) : null}
        {movement.reason || movement.reference ? (
          <Text style={styles.rowMeta} numberOfLines={2}>
            {[movement.reason, movement.reference ? `Ref ${movement.reference}` : null]
              .filter(Boolean)
              .join(" · ")}
          </Text>
        ) : null}
      </View>
      <View style={styles.right}>
        <Text style={[styles.qty, negative ? styles.neg : styles.pos]}>
          {formatSignedQuantity(movement.quantityDelta)} {movement.unit}
        </Text>
        {movement.totalCost ? (
          <Text style={styles.rowMeta}>{formatMoney(movement.totalCost, "ETB")}</Text>
        ) : null}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1, gap: 2 },
  pressed: { opacity: 0.78 },
  row: {
    flexDirection: "row",
    alignItems: "center",
    gap: spacing.md,
    padding: spacing.md,
    borderRadius: radius.lg,
    borderWidth: 1,
    borderColor: colors.border,
    backgroundColor: colors.surface,
    ...shadows.sm,
  },
  rowIcon: {
    width: 40,
    height: 40,
    borderRadius: radius.md,
    backgroundColor: colors.brandPrimarySoft,
    alignItems: "center",
    justifyContent: "center",
  },
  rowTitle: { ...typography.bodyMedium, fontWeight: "600", color: colors.textPrimary },
  rowMeta: { ...typography.caption, color: colors.textSecondary },
  right: { alignItems: "flex-end", gap: spacing.xs },
  qty: { ...typography.bodyMedium, fontWeight: "700", color: colors.textPrimary },
  pos: { color: colors.success },
  neg: { color: colors.danger },
  movement: {
    flexDirection: "row",
    gap: spacing.md,
    padding: spacing.md,
    borderRadius: radius.lg,
    borderWidth: 1,
    borderColor: colors.border,
    backgroundColor: colors.surface,
  },
  moveIcon: {
    width: 32,
    height: 32,
    borderRadius: 16,
    alignItems: "center",
    justifyContent: "center",
  },
  moveIn: { backgroundColor: colors.successSoft },
  moveOut: { backgroundColor: colors.dangerSoft },
});
