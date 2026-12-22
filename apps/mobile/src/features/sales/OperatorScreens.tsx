import { useState } from "react";
import { RefreshControl, StyleSheet, Text, View } from "react-native";
import { useRouter } from "expo-router";
import {
  AppHeader,
  Button,
  Card,
  EmptyState,
  ErrorState,
  LoadingState,
  Notice,
  ScreenContainer,
} from "@/components/ui";
import { useAuth } from "@/features/auth/AuthProvider";
import { useMySales, useProducts, useTodaySummary } from "@/features/sales/api";
import { productTitle } from "@/features/sales/model";
import {
  availableToSell,
  buildHistory,
  paymentLabel,
  unconfirmedTotals,
} from "@/features/sales/sale-model";
import { SaleRow } from "@/features/sales/SalesUi";
import { StockRequestDashboard } from "@/features/stock-requests/Dashboard";
import { formatDateTime, formatMoney } from "@/lib/format";
import { useConnectivity } from "@/offline/connectivity";
import { useOutbox } from "@/offline/outbox";
import { colors, spacing, typography } from "@/theme";

/** Everything the operator needs to know about this phone's connection and unsent sales. */
function PhoneStatus() {
  const router = useRouter();
  const { online } = useConnectivity();
  const { entries, lastSyncedAt } = useOutbox();
  const waiting = unconfirmedTotals(entries);
  return (
    <Card variant="muted">
      <Text style={styles.cardTitle}>This phone</Text>
      <Text style={styles.body}>
        {online ? "Online" : "Offline. Everything you do is saved on this phone."}
      </Text>
      <Text style={styles.body}>
        {entries.length === 0
          ? "Nothing is waiting to be sent."
          : `${entries.length} ${entries.length === 1 ? "change is" : "changes are"} waiting to be sent.`}
      </Text>
      {waiting.count > 0 ? (
        <Text style={waiting.needAttention > 0 ? styles.alert : styles.body}>
          {waiting.count} {waiting.count === 1 ? "sale" : "sales"} (ETB {waiting.amount}) not confirmed yet
          {waiting.needAttention > 0 ? `, ${waiting.needAttention} need attention` : ""}.
        </Text>
      ) : null}
      <Text style={styles.caption}>
        Last sent: {lastSyncedAt ? formatDateTime(new Date(lastSyncedAt).toISOString()) : "not yet"}
      </Text>
      <Text style={styles.link} onPress={() => router.push("/sync")} accessibilityRole="link">
        See sync status
      </Text>
    </Card>
  );
}

/** Sales operator home: what to do next and how this phone is doing. */
export function OperatorHome() {
  const router = useRouter();
  const { activeMembership, state } = useAuth();
  const name = state.status === "signedIn" ? state.account.profile?.fullName?.split(" ")[0] : null;
  const { entries } = useOutbox();
  const today = useTodaySummary(entries.length);

  return (
    <ScreenContainer contentStyle={styles.content}>
      <AppHeader
        eyebrow="AKA LOZI"
        title={name ? `Hello, ${name}` : "Hello"}
        subtitle={activeMembership ? "Sales operator" : undefined}
      />
      {today.state.status === "ready" ? (
        <Card>
          <Text style={styles.caption}>Today, confirmed</Text>
          <Text style={styles.big}>{formatMoney(today.state.data.totalAmount, "ETB")}</Text>
          <Text style={styles.body}>
            {today.state.data.salesCount} {today.state.data.salesCount === 1 ? "sale" : "sales"}
          </Text>
        </Card>
      ) : null}
      <Button label="New sale" onPress={() => router.push("/sell/new")} />
      <Button label="My sales" variant="outline" onPress={() => router.push("/sell/history")} />
      <PhoneStatus />
    </ScreenContainer>
  );
}

/** Screen 1 of 6: today's totals, a big "New sale" button, and the latest sales. */
export function OperatorSalesTab() {
  const router = useRouter();
  const { entries } = useOutbox();
  const [reloadToken, setReloadToken] = useState(0);
  const token = reloadToken + entries.length;
  const today = useTodaySummary(token);
  const sales = useMySales(token);
  const reload = () => setReloadToken((n) => n + 1);

  const confirmed = sales.state.status === "ready" ? sales.state.data : [];
  const confirmedIds = new Set(confirmed.map((s) => s.clientSaleId));
  const waiting = unconfirmedTotals(entries, confirmedIds);
  const recent = buildHistory(confirmed, entries).slice(0, 5);
  const savedCopy =
    today.state.status === "ready" && today.state.savedAt
      ? formatDateTime(new Date(today.state.savedAt).toISOString())
      : null;

  return (
    <ScreenContainer
      contentStyle={styles.content}
      refreshControl={<RefreshControl refreshing={today.isRefreshing || sales.isRefreshing} onRefresh={reload} />}
    >
      <AppHeader eyebrow="AKA LOZI" title="Sales" subtitle="Today's sales" />

      {today.state.status === "loading" ? (
        <LoadingState compact message="Loading today's sales..." />
      ) : today.state.status === "ready" ? (
        <Card>
          <Text style={styles.caption}>Confirmed today</Text>
          <Text style={styles.big}>{formatMoney(today.state.data.totalAmount, "ETB")}</Text>
          <Text style={styles.body}>
            {today.state.data.salesCount} {today.state.data.salesCount === 1 ? "sale" : "sales"}
          </Text>
          {today.state.data.byPaymentMethod.length > 0 ? <View style={styles.divider} /> : null}
          {today.state.data.byPaymentMethod.map((m) => (
            <View key={m.paymentMethod} style={styles.methodRow}>
              <Text style={styles.body}>
                {paymentLabel(m.paymentMethod)} ({m.salesCount})
              </Text>
              <Text style={styles.methodAmount}>{formatMoney(m.totalAmount, "ETB")}</Text>
            </View>
          ))}
          {savedCopy ? <Text style={styles.caption}>Last updated {savedCopy}</Text> : null}
        </Card>
      ) : (
        <ErrorState
          message={today.state.status === "error" ? today.state.message : "Not available for your role."}
          onRetry={reload}
        />
      )}

      {waiting.count > 0 ? (
        <Notice
          tone={waiting.needAttention > 0 ? "error" : "warning"}
          message={`${waiting.count} ${waiting.count === 1 ? "sale" : "sales"} worth ETB ${waiting.amount} ${waiting.count === 1 ? "is" : "are"} not confirmed yet and not counted above.${waiting.needAttention > 0 ? ` ${waiting.needAttention} need your attention.` : ""}`}
        />
      ) : null}

      <Button label="New sale" onPress={() => router.push("/sell/new")} />

      <View style={styles.headRow}>
        <Text style={styles.section}>Recent sales</Text>
        <Text style={styles.link} onPress={() => router.push("/sell/history")} accessibilityRole="link">
          See all
        </Text>
      </View>
      {recent.length === 0 ? (
        <EmptyState
          icon="receipt-outline"
          title="No sales yet"
          description="Record your first sale and it will appear here."
        />
      ) : (
        <View style={styles.list}>
          {recent.map((item) => (
            <SaleRow key={item.key} item={item} onPress={() => router.push(`/sell/${item.key}`)} />
          ))}
        </View>
      )}
      <PhoneStatus />
    </ScreenContainer>
  );
}

/** Finished products on hand, minus anything already promised in sales waiting on this phone. */
export function OperatorStockTab() {
  const { entries } = useOutbox();
  const [reloadToken, setReloadToken] = useState(0);
  const products = useProducts(reloadToken);
  const saved =
    products.state.status === "ready" && products.state.savedAt
      ? formatDateTime(new Date(products.state.savedAt).toISOString())
      : null;

  return (
    <ScreenContainer
      contentStyle={styles.content}
      refreshControl={
        <RefreshControl refreshing={products.isRefreshing} onRefresh={() => setReloadToken((n) => n + 1)} />
      }
    >
      <AppHeader eyebrow="AKA LOZI" title="Stock" subtitle="Finished products you can sell" />
      {products.state.status === "loading" ? (
        <LoadingState compact message="Loading stock..." />
      ) : products.state.status !== "ready" ? (
        <ErrorState
          message={products.state.status === "error" ? products.state.message : "Not available."}
          onRetry={() => setReloadToken((n) => n + 1)}
        />
      ) : products.state.data.length === 0 ? (
        <EmptyState
          icon="storefront-outline"
          title="No products yet"
          description="A founder will add the products you sell and their prices."
        />
      ) : (
        <View style={styles.list}>
          {products.state.data
            .filter((p) => p.isActive)
            .map((product) => {
              const left = availableToSell(product, entries);
              return (
                <Card key={product.id}>
                  <View style={styles.methodRow}>
                    <View style={styles.flex}>
                      <Text style={styles.cardTitle}>{productTitle(product)}</Text>
                      <Text style={styles.body}>
                        {product.price ? formatMoney(product.price, product.currency) : "No price"}
                      </Text>
                    </View>
                    <View style={styles.right}>
                      <Text style={left === 0 ? styles.out : styles.stock}>{left}</Text>
                      <Text style={styles.caption}>{left === 0 ? "out of stock" : "in stock"}</Text>
                    </View>
                  </View>
                </Card>
              );
            })}
          {saved ? <Text style={styles.caption}>Stock as of {saved}. Pull down to refresh.</Text> : null}
        </View>
      )}
    </ScreenContainer>
  );
}

export function OperatorRequestsTab() {
  return (
    <StockRequestDashboard
      header={<AppHeader eyebrow="AKA LOZI" title="Requests" subtitle="Ask the founders for stock and supplies" />}
    />
  );
}

const styles = StyleSheet.create({
  content: { gap: spacing.md },
  list: { gap: spacing.md },
  flex: { flex: 1 },
  right: { alignItems: "flex-end" },
  headRow: { flexDirection: "row", alignItems: "center", justifyContent: "space-between" },
  methodRow: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: spacing.md },
  methodAmount: { ...typography.bodyMedium, color: colors.textPrimary },
  divider: { height: 1, backgroundColor: colors.border, marginVertical: spacing.sm },
  section: { ...typography.h3, color: colors.textPrimary },
  cardTitle: { ...typography.h3, color: colors.textPrimary },
  big: { ...typography.h1, color: colors.brandPrimary },
  body: { ...typography.body, color: colors.textSecondary },
  alert: { ...typography.bodyMedium, color: colors.danger },
  caption: { ...typography.caption, color: colors.textMuted },
  stock: { ...typography.h2, color: colors.brandPrimary },
  out: { ...typography.h2, color: colors.danger },
  link: { ...typography.label, color: colors.brandPrimary, marginTop: spacing.xs },
});
