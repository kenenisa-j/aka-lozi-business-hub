import { useState } from "react";
import { StyleSheet, Text, View } from "react-native";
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
import { useAuth } from "@/features/auth/AuthProvider";
import { describeSalesError, submitSale, useProducts } from "@/features/sales/api";
import { cartStore, useCart } from "@/features/sales/cart-store";
import { productTitle } from "@/features/sales/model";
import {
  buildSaleBody,
  cartIssues,
  cartTotal,
  formatCents,
  lineAmountCents,
  paymentLabel,
  parseSaleDetail,
} from "@/features/sales/sale-model";
import { useSafeBack } from "@/hooks/use-safe-back";
import { formatMoney } from "@/lib/format";
import { useConnectivity } from "@/offline/connectivity";
import { useOutbox } from "@/offline/outbox";
import { colors, radius, spacing, typography } from "@/theme";

type Result =
  | { kind: "confirmed"; saleId: string | null; saleRef: string; total: string }
  | { kind: "saved"; clientSaleId: string; total: string };

/** Screen 4 of 6: check the sale, then confirm it. */
export default function SaleConfirmationScreen() {
  const goBack = useSafeBack("/sell/new");
  const router = useRouter();
  const { activeMembership, authorizedRequest } = useAuth();
  const cart = useCart();
  const [reloadToken, setReloadToken] = useState(0);
  const products = useProducts(reloadToken);
  const { online } = useConnectivity();
  const { entries } = useOutbox();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<Result | null>(null);
  const businessId = activeMembership?.businessId ?? null;

  if (result) {
    return (
      <ScreenContainer contentStyle={styles.content}>
        <BrandHeader />
        <View style={styles.resultBox}>
          <View style={[styles.resultIcon, result.kind === "confirmed" ? styles.iconOk : styles.iconWait]}>
            <Ionicons
              name={result.kind === "confirmed" ? "checkmark-circle" : "time"}
              size={44}
              color={result.kind === "confirmed" ? colors.success : colors.warning}
            />
          </View>
          <Text style={styles.resultTitle} accessibilityRole="header">
            {result.kind === "confirmed" ? "Sale confirmed" : "Saved on this phone"}
          </Text>
          <Text style={styles.resultAmount}>{formatMoney(result.total, "ETB")}</Text>
          <Text style={styles.resultText}>
            {result.kind === "confirmed"
              ? `${result.saleRef} is recorded and the stock has been updated.`
              : "This sale is NOT confirmed yet. It will be sent automatically when you are back online. If there isn't enough stock then, it will be marked for your attention."}
          </Text>
        </View>
        {result.kind === "confirmed" && result.saleId ? (
          <Button label="View sale" variant="outline" onPress={() => router.replace(`/sell/${result.saleId}`)} />
        ) : result.kind === "saved" ? (
          <Button
            label="See this sale"
            variant="outline"
            onPress={() => router.replace(`/sell/local-${result.clientSaleId}`)}
          />
        ) : null}
        <Button label="Record another sale" onPress={() => router.replace("/sell/new")} />
        <Button label="Back to sales" variant="ghost" onPress={() => router.replace("/(tabs)/sales")} />
      </ScreenContainer>
    );
  }

  if (products.state.status === "loading") {
    return (
      <ScreenContainer>
        <BrandHeader onBack={goBack} />
        <LoadingState message="Checking the sale..." />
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
  if (cart.lines.length === 0 || cart.paymentMethod === null) {
    return (
      <ScreenContainer>
        <BrandHeader onBack={goBack} />
        <EmptyState
          icon="cart-outline"
          title="Nothing to confirm"
          description="Add products and choose how the customer paid first."
          actionLabel="New sale"
          onAction={() => router.replace("/sell/new")}
        />
      </ScreenContainer>
    );
  }

  const list = products.state.data;
  const paymentMethod = cart.paymentMethod;
  const issues = cartIssues(cart.lines, list, entries, online);
  const total = cartTotal(cart.lines, list);

  const confirm = async () => {
    if (!businessId || busy || issues.length > 0) return;
    setBusy(true);
    setError(null);
    try {
      const body = buildSaleBody({
        clientSaleId: cartStore.ensureSaleId(),
        paymentMethod,
        soldAt: new Date(),
        cart: cart.lines,
        products: list,
      });
      const outcome = await submitSale(authorizedRequest, {
        businessId,
        body,
        itemCount: cart.lines.reduce((n, l) => n + l.quantity, 0),
        total,
      });
      cartStore.clear();
      if (outcome.kind === "sent") {
        let saleId: string | null = null;
        let saleRef = "Your sale";
        try {
          const sale = parseSaleDetail(outcome.payload);
          saleId = sale.id;
          saleRef = sale.saleRef;
        } catch {
          // The sale is recorded; only the reference could not be read.
        }
        setResult({ kind: "confirmed", saleId, saleRef, total });
      } else {
        setResult({ kind: "saved", clientSaleId: body.clientSaleId, total });
      }
    } catch (caught) {
      setError(describeSalesError(caught));
      // Stock or prices may have changed: load the latest so the sale can be corrected.
      setReloadToken((n) => n + 1);
    } finally {
      setBusy(false);
    }
  };

  return (
    <ScreenContainer contentStyle={styles.content}>
      <BrandHeader onBack={goBack} />
      <Text style={styles.title} accessibilityRole="header">
        Confirm sale
      </Text>

      <Card>
        {cart.lines.map((line) => {
          const product = list.find((p) => p.id === line.productId);
          if (!product) return null;
          const amount = lineAmountCents(product, line.quantity);
          return (
            <View key={line.productId} style={styles.line}>
              <View style={styles.flex}>
                <Text style={styles.name}>{productTitle(product)}</Text>
                <Text style={styles.muted}>
                  {line.quantity} × {product.price ? formatMoney(product.price, product.currency) : "—"}
                </Text>
              </View>
              <Text style={styles.amount}>
                {amount === null ? "—" : formatMoney(formatCents(amount), product.currency)}
              </Text>
            </View>
          );
        })}
        <View style={styles.divider} />
        <View style={styles.line}>
          <Text style={styles.muted}>Paid by</Text>
          <Text style={styles.name}>{paymentLabel(paymentMethod)}</Text>
        </View>
        <View style={styles.line}>
          <Text style={styles.totalLabel}>Total</Text>
          <Text style={styles.total}>{formatMoney(total, "ETB")}</Text>
        </View>
      </Card>

      {issues.length > 0 ? <Notice tone="error" message={issues.map((i) => i.message).join(" ")} /> : null}
      {error ? <Notice tone="error" message={error} /> : null}
      {!online ? (
        <Notice
          tone="warning"
          message="You're offline. Confirming will save this sale on your phone. It only counts once it reaches AKA LOZI."
        />
      ) : (
        <Notice tone="info" message="Confirming records the sale and takes the jars out of stock." />
      )}

      <Button
        label={online ? "Confirm sale" : "Save sale on this phone"}
        onPress={() => void confirm()}
        loading={busy}
        disabled={issues.length > 0}
      />
      <Button label="Change sale" variant="outline" onPress={goBack} disabled={busy} />
    </ScreenContainer>
  );
}

const styles = StyleSheet.create({
  content: { gap: spacing.md },
  title: { ...typography.h1, color: colors.textPrimary },
  flex: { flex: 1 },
  line: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: spacing.md, paddingVertical: spacing.xs },
  name: { ...typography.bodyMedium, color: colors.textPrimary },
  muted: { ...typography.body, color: colors.textSecondary },
  amount: { ...typography.bodyMedium, color: colors.textPrimary },
  divider: { height: 1, backgroundColor: colors.border, marginVertical: spacing.sm },
  totalLabel: { ...typography.h3, color: colors.textSecondary },
  total: { ...typography.h2, color: colors.brandPrimary },
  resultBox: { alignItems: "center", gap: spacing.sm, paddingVertical: spacing.xl },
  resultIcon: { width: 84, height: 84, borderRadius: radius.pill, alignItems: "center", justifyContent: "center" },
  iconOk: { backgroundColor: colors.successSoft },
  iconWait: { backgroundColor: colors.warningSoft },
  resultTitle: { ...typography.h1, color: colors.textPrimary, textAlign: "center" },
  resultAmount: { ...typography.h2, color: colors.brandPrimary },
  resultText: { ...typography.body, color: colors.textSecondary, textAlign: "center" },
});
