import { Alert, StyleSheet, Text, View } from "react-native";
import { useRouter, useLocalSearchParams } from "expo-router";
import {
  Badge,
  BrandHeader,
  Button,
  Card,
  EmptyState,
  ErrorState,
  LoadingState,
  Notice,
  ScreenContainer,
} from "@/components/ui";
import { useMySales, useProducts, useSaleDetail } from "@/features/sales/api";
import { productTitle } from "@/features/sales/model";
import {
  findQueuedSale,
  paymentLabel,
  syncStateOf,
  type ConfirmedSale,
} from "@/features/sales/sale-model";
import { SyncBadge } from "@/features/sales/SalesUi";
import { useSafeBack } from "@/hooks/use-safe-back";
import { formatDateTime, formatMoney } from "@/lib/format";
import { outbox, useOutbox } from "@/offline/outbox";
import { colors, spacing, typography } from "@/theme";

const LOCAL = "local-";

/** Screen 6 of 6: one sale. Either confirmed by AKA LOZI, or still on this phone. */
export default function SaleDetailsScreen() {
  const goBack = useSafeBack("/sell/history");
  const { saleId } = useLocalSearchParams<{ saleId: string }>();
  const id = typeof saleId === "string" ? saleId : "";
  return id.startsWith(LOCAL) ? (
    <WaitingSale clientSaleId={id.slice(LOCAL.length)} goBack={goBack} />
  ) : (
    <ConfirmedSaleView saleId={id} goBack={goBack} />
  );
}

function WaitingSale({ clientSaleId, goBack }: { clientSaleId: string; goBack: () => void }) {
  const router = useRouter();
  const { entries } = useOutbox();
  const products = useProducts(0);
  const confirmed = useMySales(0);
  const queued = findQueuedSale(entries, clientSaleId);
  const accepted =
    confirmed.state.status === "ready"
      ? confirmed.state.data.find((s) => s.clientSaleId === clientSaleId)
      : undefined;

  if (!queued) {
    return (
      <ScreenContainer>
        <BrandHeader onBack={goBack} />
        {accepted ? (
          <EmptyState
            icon="checkmark-circle-outline"
            title="This sale was confirmed"
            description="AKA LOZI has accepted it. You can see it in your sales."
            actionLabel="Open sale"
            onAction={() => router.replace(`/sell/${accepted.id}`)}
          />
        ) : (
          <EmptyState
            icon="help-circle-outline"
            title="Sale not found"
            description="This sale is no longer waiting on this phone."
            actionLabel="My sales"
            onAction={() => router.replace("/sell/history")}
          />
        )}
      </ScreenContainer>
    );
  }

  const state = syncStateOf(queued.status);
  const entry = entries.find((e) => e.id === queued.entryId);
  const names = products.state.status === "ready" ? products.state.data : [];
  const discard = () =>
    Alert.alert(
      "Remove this sale?",
      "It has not been recorded. If you remove it, this sale is lost and the customer's payment is not counted. Only do this if the sale did not happen.",
      [
        { text: "Keep it", style: "cancel" },
        {
          text: "Remove sale",
          style: "destructive",
          onPress: () => {
            outbox.discard(queued.entryId);
            goBack();
          },
        },
      ],
    );

  return (
    <ScreenContainer contentStyle={styles.content}>
      <BrandHeader onBack={goBack} />
      <Text style={styles.title} accessibilityRole="header">
        Sale on this phone
      </Text>
      <View style={styles.headRow}>
        <Text style={styles.total}>{formatMoney(queued.totalAmount, "ETB")}</Text>
        <SyncBadge state={state} />
      </View>

      {state === "waiting" ? (
        <Notice tone="warning" message="Not confirmed yet. It will be sent automatically when you are online." />
      ) : (
        <Notice
          tone="error"
          message={
            queued.message ??
            "AKA LOZI could not accept this sale. Nothing was recorded and no stock was taken out."
          }
        />
      )}

      <Card>
        {queued.lines.map((line) => {
          const product = names.find((p) => p.id === line.productId);
          return (
            <View key={line.productId} style={styles.line}>
              <View style={styles.flex}>
                <Text style={styles.name}>{product ? productTitle(product) : "Product"}</Text>
                <Text style={styles.muted}>
                  {line.quantity} × {formatMoney(line.unitPrice, "ETB")}
                </Text>
              </View>
            </View>
          );
        })}
        <View style={styles.divider} />
        <Row label="Paid by" value={paymentLabel(queued.paymentMethod)} />
        <Row label="Sold" value={formatDateTime(queued.soldAt)} />
        {entry && entry.attempts > 0 ? <Row label="Tries" value={String(entry.attempts)} /> : null}
      </Card>

      {state !== "waiting" ? (
        <>
          <Button label="Try sending again" onPress={() => outbox.retry(queued.entryId)} />
          <Button label="Remove this sale" variant="outline" onPress={discard} />
        </>
      ) : null}
      <Button label="Sync status" variant="ghost" onPress={() => router.push("/sync")} />
    </ScreenContainer>
  );
}

function ConfirmedSaleView({ saleId, goBack }: { saleId: string; goBack: () => void }) {
  const list = useMySales(0);
  const fromList: ConfirmedSale | undefined =
    list.state.status === "ready" ? list.state.data.find((s) => s.id === saleId) : undefined;
  const detail = useSaleDetail(fromList ? null : saleId);
  const sale = fromList ?? (detail.state.status === "ready" ? detail.state.data : null);

  if (!sale) {
    return (
      <ScreenContainer>
        <BrandHeader onBack={goBack} />
        {detail.state.status === "loading" || list.state.status === "loading" ? (
          <LoadingState message="Loading sale..." />
        ) : (
          <ErrorState
            message={detail.state.status === "error" ? detail.state.message : "This sale could not be found."}
          />
        )}
      </ScreenContainer>
    );
  }

  const cancelled = sale.status === "voided";
  const itemCount = sale.lines.reduce((n, l) => n + l.quantity, 0);
  return (
    <ScreenContainer contentStyle={styles.content}>
      <BrandHeader onBack={goBack} />
      <Text style={styles.title} accessibilityRole="header">
        {sale.saleRef}
      </Text>
      <View style={styles.headRow}>
        <Text style={styles.total}>{formatMoney(sale.totalAmount, "ETB")}</Text>
        {cancelled ? <Badge label="Cancelled" tone="neutral" /> : <SyncBadge state="synced" />}
      </View>

      {cancelled ? (
        <Notice
          tone="warning"
          message={`This sale was cancelled by a founder${sale.voidReason ? `: ${sale.voidReason}` : "."}`}
        />
      ) : null}

      <Card>
        {sale.lines.map((line) => (
          <View key={`${line.productId}`} style={styles.line}>
            <View style={styles.flex}>
              <Text style={styles.name}>
                {line.productName} {line.sizeLabel}
              </Text>
              <Text style={styles.muted}>
                {line.quantity} × {formatMoney(line.unitPrice, "ETB")}
              </Text>
            </View>
            <Text style={styles.name}>{formatMoney(line.lineTotal, "ETB")}</Text>
          </View>
        ))}
        <View style={styles.divider} />
        <Row label="Items" value={String(itemCount)} />
        <Row label="Paid by" value={paymentLabel(sale.paymentMethod)} />
        <Row label="Sold" value={formatDateTime(sale.soldAt)} />
        <Row label="Confirmed" value={formatDateTime(sale.recordedAt)} />
      </Card>
      <Text style={styles.footnote}>
        A confirmed sale can&apos;t be edited. If something is wrong, ask a founder to cancel it.
      </Text>
    </ScreenContainer>
  );
}

function Row({ label, value }: { label: string; value: string }) {
  return (
    <View style={styles.line}>
      <Text style={styles.muted}>{label}</Text>
      <Text style={styles.name}>{value}</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  content: { gap: spacing.md },
  title: { ...typography.h1, color: colors.textPrimary },
  headRow: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: spacing.md },
  total: { ...typography.h2, color: colors.brandPrimary },
  flex: { flex: 1 },
  line: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: spacing.md, paddingVertical: spacing.xs },
  name: { ...typography.bodyMedium, color: colors.textPrimary },
  muted: { ...typography.body, color: colors.textSecondary },
  divider: { height: 1, backgroundColor: colors.border, marginVertical: spacing.sm },
  footnote: { ...typography.caption, color: colors.textMuted },
});
