import { Pressable, StyleSheet, Text, View } from "react-native";
import { Ionicons } from "@expo/vector-icons";
import { useRouter } from "expo-router";
import {
  BrandHeader,
  Button,
  Card,
  EmptyState,
  ErrorState,
  LoadingState,
  Notice,
  ScreenContainer,
} from "@/components/ui";
import { cartStore, useCart } from "@/features/sales/cart-store";
import { useProducts } from "@/features/sales/api";
import { productTitle } from "@/features/sales/model";
import {
  availableToSell,
  cartIssues,
  cartTotal,
  formatCents,
  lineAmountCents,
} from "@/features/sales/sale-model";
import { PaymentPicker } from "@/features/sales/SalesUi";
import { useSafeBack } from "@/hooks/use-safe-back";
import { formatMoney } from "@/lib/format";
import { useConnectivity } from "@/offline/connectivity";
import { useOutbox } from "@/offline/outbox";
import { colors, radius, spacing, typography } from "@/theme";

/** Screen 2 of 6: build the sale. Choose products, how many, and how the customer paid. */
export default function NewSaleScreen() {
  const goBack = useSafeBack("/(tabs)/sales");
  const router = useRouter();
  const cart = useCart();
  const products = useProducts(0);
  const { online } = useConnectivity();
  const { entries } = useOutbox();

  if (products.state.status === "loading") {
    return (
      <ScreenContainer>
        <BrandHeader onBack={goBack} />
        <LoadingState message="Loading products..." />
      </ScreenContainer>
    );
  }
  if (products.state.status !== "ready") {
    return (
      <ScreenContainer>
        <BrandHeader onBack={goBack} />
        <ErrorState
          message={products.state.status === "error" ? products.state.message : "Not available for your role."}
        />
      </ScreenContainer>
    );
  }

  const list = products.state.data.filter((p) => p.isActive);
  const issues = cartIssues(cart.lines, list, entries, online);
  const total = cartTotal(cart.lines, list);
  const ready = cart.lines.length > 0 && cart.paymentMethod !== null && issues.length === 0;

  return (
    <ScreenContainer contentStyle={styles.content}>
      <BrandHeader onBack={goBack} />
      <Text style={styles.title} accessibilityRole="header">
        New sale
      </Text>

      <Text style={styles.section}>Products</Text>
      {cart.lines.length === 0 ? (
        <EmptyState
          icon="cart-outline"
          title="No products added"
          description="Choose what the customer is buying."
          actionLabel="Choose products"
          onAction={() => router.push("/sell/products")}
        />
      ) : (
        <View style={styles.list}>
          {cart.lines.map((line) => {
            const product = list.find((p) => p.id === line.productId);
            if (!product) return null;
            const amount = lineAmountCents(product, line.quantity);
            const left = availableToSell(product, entries);
            const problem = issues.find((i) => i.productId === product.id);
            return (
              <Card key={line.productId} variant="outlined">
                <Text style={styles.name}>{productTitle(product)}</Text>
                <Text style={styles.muted}>
                  {product.price ? `${formatMoney(product.price, product.currency)} each` : "No price"}
                  {online ? ` · ${left} in stock` : ""}
                </Text>
                <View style={styles.qtyRow}>
                  <View style={styles.stepper}>
                    <StepButton
                      icon="remove"
                      label="One less"
                      onPress={() => cartStore.setQuantity(line.productId, line.quantity - 1)}
                    />
                    <Text style={styles.qty} accessibilityLabel={`Quantity ${line.quantity}`}>
                      {line.quantity}
                    </Text>
                    <StepButton
                      icon="add"
                      label="One more"
                      onPress={() => cartStore.setQuantity(line.productId, line.quantity + 1)}
                    />
                  </View>
                  <Text style={styles.lineAmount}>
                    {amount === null ? "—" : formatMoney(formatCents(amount), product.currency)}
                  </Text>
                </View>
                {problem ? <Text style={styles.problem}>{problem.message}</Text> : null}
              </Card>
            );
          })}
          <Button label="+ Add another product" variant="outline" onPress={() => router.push("/sell/products")} />
        </View>
      )}

      <Text style={styles.section}>How did the customer pay?</Text>
      <PaymentPicker value={cart.paymentMethod} onChange={(m) => cartStore.setPayment(m)} />

      <Card variant="muted">
        <View style={styles.totalRow}>
          <Text style={styles.totalLabel}>Total</Text>
          <Text style={styles.total}>{formatMoney(total, "ETB")}</Text>
        </View>
      </Card>

      {!online ? (
        <Notice
          tone="info"
          message="You're offline. The sale will be saved on this phone and is only confirmed once it reaches AKA LOZI."
        />
      ) : null}

      <Button label="Review sale" onPress={() => router.push("/sell/confirm")} disabled={!ready} />
      {cart.lines.length > 0 ? (
        <Button label="Clear this sale" variant="ghost" onPress={() => cartStore.clear()} />
      ) : null}
    </ScreenContainer>
  );
}

function StepButton({
  icon,
  label,
  onPress,
}: {
  icon: "add" | "remove";
  label: string;
  onPress: () => void;
}) {
  return (
    <Pressable
      onPress={onPress}
      accessibilityRole="button"
      accessibilityLabel={label}
      style={({ pressed }) => [styles.step, pressed && styles.stepPressed]}
      hitSlop={6}
    >
      <Ionicons name={icon} size={22} color={colors.brandPrimary} />
    </Pressable>
  );
}

const styles = StyleSheet.create({
  content: { gap: spacing.md },
  title: { ...typography.h1, color: colors.textPrimary },
  section: { ...typography.h3, color: colors.textPrimary, marginTop: spacing.sm },
  list: { gap: spacing.md },
  name: { ...typography.h3, color: colors.textPrimary },
  muted: { ...typography.body, color: colors.textSecondary },
  qtyRow: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", marginTop: spacing.md },
  stepper: { flexDirection: "row", alignItems: "center", gap: spacing.md },
  step: {
    width: 44,
    height: 44,
    borderRadius: radius.md,
    borderWidth: 1,
    borderColor: colors.brandBorder,
    backgroundColor: colors.brandPrimarySoft,
    alignItems: "center",
    justifyContent: "center",
  },
  stepPressed: { opacity: 0.7 },
  qty: { ...typography.h2, color: colors.textPrimary, minWidth: 36, textAlign: "center" },
  lineAmount: { ...typography.bodyMedium, color: colors.textPrimary },
  problem: { ...typography.caption, color: colors.danger, marginTop: spacing.sm },
  totalRow: { flexDirection: "row", alignItems: "center", justifyContent: "space-between" },
  totalLabel: { ...typography.h3, color: colors.textSecondary },
  total: { ...typography.h1, color: colors.brandPrimary },
});
