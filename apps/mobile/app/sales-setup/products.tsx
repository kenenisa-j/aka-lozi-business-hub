import { useState } from "react";
import { StyleSheet, Text, View } from "react-native";
import {
  Badge,
  BrandHeader,
  Button,
  Card,
  EmptyState,
  ErrorState,
  Input,
  LoadingState,
  Notice,
  ScreenContainer,
} from "@/components/ui";
import { useAuth } from "@/features/auth/AuthProvider";
import { useSafeBack } from "@/hooks/use-safe-back";
import { describeSalesError, salesPaths, useProducts } from "@/features/sales/api";
import { isValidPriceInput, productTitle, type SellableProduct } from "@/features/sales/model";
import { formatMoney } from "@/lib/format";
import { colors, spacing, typography } from "@/theme";

/** Founders set up what is sold, in which sizes, and at what price. */
export default function ProductsScreen() {
  const goBack = useSafeBack("/(tabs)/more");
  const { activeMembership, authorizedRequest } = useAuth();
  const businessId = activeMembership?.businessId ?? null;
  const canEdit = activeMembership?.role === "partner";
  const [reloadToken, setReloadToken] = useState(0);
  const products = useProducts(reloadToken);
  const reload = () => setReloadToken((n) => n + 1);
  const [adding, setAdding] = useState(false);

  return (
    <ScreenContainer contentStyle={styles.content} keyboardAware>
      <BrandHeader onBack={goBack} />
      <Text style={styles.title} accessibilityRole="header">
        Products &amp; prices
      </Text>
      <Text style={styles.subtitle}>
        What AKA LOZI sells, each size, and its price. The sales operator sees these prices and
        cannot change them.
      </Text>

      {!canEdit ? (
        <Notice tone="info" message="Only the founders can add products or change prices." />
      ) : null}

      {canEdit && !adding ? (
        <Button label="+ Add a product" variant="outline" onPress={() => setAdding(true)} />
      ) : null}
      {canEdit && adding && businessId ? (
        <AddProductForm
          businessId={businessId}
          request={authorizedRequest}
          onCancel={() => setAdding(false)}
          onSaved={() => {
            setAdding(false);
            reload();
          }}
        />
      ) : null}

      {products.state.status === "loading" ? (
        <LoadingState message="Loading products..." />
      ) : products.state.status !== "ready" ? (
        <ErrorState
          message={products.state.status === "error" ? products.state.message : "Not available for your role."}
          onRetry={reload}
        />
      ) : products.state.data.length === 0 ? (
        <EmptyState
          icon="storefront-outline"
          title="No products yet"
          description={
            canEdit
              ? "Add the first product, for example Peanut butter 250g, with its price."
              : "A founder will add the products that are sold."
          }
        />
      ) : (
        <View style={styles.list}>
          {products.state.data.map((product) => (
            <ProductCard
              key={product.id}
              product={product}
              canEdit={canEdit}
              businessId={businessId}
              request={authorizedRequest}
              onChanged={reload}
            />
          ))}
        </View>
      )}
    </ScreenContainer>
  );
}

type Request = ReturnType<typeof useAuth>["authorizedRequest"];

function AddProductForm({
  businessId,
  request,
  onCancel,
  onSaved,
}: {
  businessId: string;
  request: Request;
  onCancel: () => void;
  onSaved: () => void;
}) {
  const [name, setName] = useState("Peanut butter");
  const [size, setSize] = useState("");
  const [price, setPrice] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const save = async () => {
    if (!name.trim() || !size.trim()) {
      setError("Enter the product name and its size, for example 250g.");
      return;
    }
    if (!isValidPriceInput(price)) {
      setError("Enter the price in ETB, for example 150 or 99.50.");
      return;
    }
    setBusy(true);
    setError(null);
    try {
      await request(salesPaths.products(businessId), {
        method: "POST",
        body: { name: name.trim(), sizeLabel: size.trim(), price: price.trim() },
      });
      onSaved();
    } catch (caught) {
      setError(describeSalesError(caught));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Card>
      <Text style={styles.cardTitle}>New product</Text>
      <Input label="Name" value={name} onChangeText={setName} maxLength={120} />
      <Input
        label="Size"
        value={size}
        onChangeText={setSize}
        placeholder="250g, 500g, 1kg"
        maxLength={40}
        helperText="Each size is its own product with its own stock and price."
      />
      <Input
        label="Price (ETB)"
        value={price}
        onChangeText={setPrice}
        keyboardType="decimal-pad"
        placeholder="e.g. 150"
        maxLength={15}
      />
      {error ? <Notice tone="error" message={error} /> : null}
      <View style={styles.actions}>
        <View style={styles.flex}>
          <Button label="Cancel" variant="ghost" onPress={onCancel} disabled={busy} />
        </View>
        <View style={styles.flex}>
          <Button label="Save product" onPress={() => void save()} loading={busy} disabled={busy} />
        </View>
      </View>
    </Card>
  );
}

function ProductCard({
  product,
  canEdit,
  businessId,
  request,
  onChanged,
}: {
  product: SellableProduct;
  canEdit: boolean;
  businessId: string | null;
  request: Request;
  onChanged: () => void;
}) {
  const [editing, setEditing] = useState(false);
  const [price, setPrice] = useState(product.price ?? "");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const run = async (action: () => Promise<unknown>) => {
    setBusy(true);
    setError(null);
    try {
      await action();
      setEditing(false);
      onChanged();
    } catch (caught) {
      setError(describeSalesError(caught));
    } finally {
      setBusy(false);
    }
  };

  const savePrice = () => {
    if (!businessId) return;
    if (!isValidPriceInput(price)) {
      setError("Enter the price in ETB, for example 150 or 99.50.");
      return;
    }
    void run(() =>
      request(salesPaths.prices(businessId, product.id), { method: "POST", body: { price: price.trim() } }),
    );
  };

  const toggle = () => {
    if (!businessId) return;
    void run(() =>
      request(salesPaths.product(businessId, product.id), {
        method: "PATCH",
        body: { isActive: !product.isActive },
      }),
    );
  };

  return (
    <Card>
      <View style={styles.row}>
        <View style={styles.flex}>
          <Text style={styles.cardTitle}>{productTitle(product)}</Text>
          <Text style={styles.price}>
            {product.price ? formatMoney(product.price, product.currency) : "No price set"}
          </Text>
        </View>
        {!product.isActive ? <Badge label="Hidden" tone="neutral" /> : null}
      </View>

      {editing ? (
        <View style={styles.editBox}>
          <Input
            label="New price (ETB)"
            value={price}
            onChangeText={setPrice}
            keyboardType="decimal-pad"
            maxLength={15}
            helperText="Past sales keep the price they were made at."
          />
          {error ? <Notice tone="error" message={error} /> : null}
          <View style={styles.actions}>
            <View style={styles.flex}>
              <Button label="Cancel" variant="ghost" onPress={() => setEditing(false)} disabled={busy} />
            </View>
            <View style={styles.flex}>
              <Button label="Save price" onPress={savePrice} loading={busy} disabled={busy} />
            </View>
          </View>
        </View>
      ) : canEdit ? (
        <View style={styles.actions}>
          <View style={styles.flex}>
            <Button label="Change price" variant="outline" onPress={() => setEditing(true)} disabled={busy} />
          </View>
          <View style={styles.flex}>
            <Button
              label={product.isActive ? "Hide" : "Show again"}
              variant="ghost"
              onPress={toggle}
              disabled={busy}
            />
          </View>
        </View>
      ) : null}
      {!editing && error ? <Notice tone="error" message={error} /> : null}
    </Card>
  );
}

const styles = StyleSheet.create({
  content: { gap: spacing.lg },
  title: { ...typography.h1, color: colors.textPrimary },
  subtitle: { ...typography.body, color: colors.textSecondary },
  list: { gap: spacing.md },
  cardTitle: { ...typography.h3, color: colors.textPrimary },
  price: { ...typography.bodyMedium, color: colors.brandPrimary, marginTop: 2 },
  row: { flexDirection: "row", alignItems: "center", gap: spacing.md },
  flex: { flex: 1 },
  actions: { flexDirection: "row", gap: spacing.md, marginTop: spacing.sm },
  editBox: { gap: spacing.sm, marginTop: spacing.sm },
});
