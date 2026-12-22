import { Pressable, StyleSheet, Text, View } from "react-native";
import { Ionicons } from "@expo/vector-icons";
import {
  BrandHeader,
  Button,
  Card,
  EmptyState,
  ErrorState,
  LoadingState,
  ScreenContainer,
} from "@/components/ui";
import { cartStore, useCart } from "@/features/sales/cart-store";
import { useProducts } from "@/features/sales/api";
import { productTitle } from "@/features/sales/model";
import { availableToSell } from "@/features/sales/sale-model";
import { useSafeBack } from "@/hooks/use-safe-back";
import { formatMoney } from "@/lib/format";
import { useConnectivity } from "@/offline/connectivity";
import { useOutbox } from "@/offline/outbox";
import { colors, radius, spacing, typography } from "@/theme";

/** Screen 3 of 6: pick the product and size, and how many. */
export default function ProductSelectionScreen() {
  const goBack = useSafeBack("/sell/new");
  const cart = useCart();
  const products = useProducts(0);
  const { online } = useConnectivity();
  const { entries } = useOutbox();

  return (
    <ScreenContainer contentStyle={styles.content}>
      <BrandHeader onBack={goBack} />
      <Text style={styles.title} accessibilityRole="header">
        Choose products
      </Text>
      <Text style={styles.subtitle}>Tap + for each jar the customer is buying.</Text>

      {products.state.status === "loading" ? (
        <LoadingState message="Loading products..." />
      ) : products.state.status !== "ready" ? (
        <ErrorState
          message={products.state.status === "error" ? products.state.message : "Not available for your role."}
        />
      ) : products.state.data.filter((p) => p.isActive).length === 0 ? (
        <EmptyState
          icon="storefront-outline"
          title="No products to sell yet"
          description="A founder needs to add the products and their prices first."
        />
      ) : (
        <View style={styles.list}>
          {products.state.data
            .filter((p) => p.isActive)
            .map((product) => {
              const inSale = cart.lines.find((l) => l.productId === product.id)?.quantity ?? 0;
              const left = availableToSell(product, entries);
              const canAdd = product.price !== null && (!online || inSale < left);
              return (
                <Card key={product.id} variant={inSale > 0 ? "elevated" : "outlined"}>
                  <View style={styles.row}>
                    <View style={styles.flex}>
                      <Text style={styles.name}>{productTitle(product)}</Text>
                      <Text style={styles.price}>
                        {product.price ? formatMoney(product.price, product.currency) : "No price set"}
                      </Text>
                      <Text style={left === 0 && online ? styles.out : styles.muted}>
                        {online ? (left === 0 ? "Out of stock" : `${left} in stock`) : "Stock is shown when online"}
                      </Text>
                    </View>
                    <View style={styles.stepper}>
                      {inSale > 0 ? (
                        <>
                          <Pressable
                            onPress={() => cartStore.setQuantity(product.id, inSale - 1)}
                            accessibilityRole="button"
                            accessibilityLabel={`One less ${productTitle(product)}`}
                            style={styles.step}
                          >
                            <Ionicons name="remove" size={22} color={colors.brandPrimary} />
                          </Pressable>
                          <Text style={styles.qty}>{inSale}</Text>
                        </>
                      ) : null}
                      <Pressable
                        onPress={() => cartStore.setQuantity(product.id, inSale + 1)}
                        disabled={!canAdd}
                        accessibilityRole="button"
                        accessibilityLabel={`Add ${productTitle(product)}`}
                        style={[styles.step, !canAdd && styles.stepOff]}
                      >
                        <Ionicons name="add" size={22} color={colors.brandPrimary} />
                      </Pressable>
                    </View>
                  </View>
                </Card>
              );
            })}
        </View>
      )}

      <Button label={cart.lines.length > 0 ? "Done" : "Back"} onPress={goBack} />
    </ScreenContainer>
  );
}

const styles = StyleSheet.create({
  content: { gap: spacing.md },
  title: { ...typography.h1, color: colors.textPrimary },
  subtitle: { ...typography.body, color: colors.textSecondary },
  list: { gap: spacing.md },
  row: { flexDirection: "row", alignItems: "center", gap: spacing.md },
  flex: { flex: 1 },
  name: { ...typography.h3, color: colors.textPrimary },
  price: { ...typography.bodyMedium, color: colors.brandPrimary },
  muted: { ...typography.caption, color: colors.textSecondary },
  out: { ...typography.caption, color: colors.danger },
  stepper: { flexDirection: "row", alignItems: "center", gap: spacing.sm },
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
  stepOff: { opacity: 0.35 },
  qty: { ...typography.h3, color: colors.textPrimary, minWidth: 28, textAlign: "center" },
});
