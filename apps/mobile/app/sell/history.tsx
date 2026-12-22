import { useState } from "react";
import { RefreshControl, StyleSheet, Text, View } from "react-native";
import { useRouter } from "expo-router";
import {
  BrandHeader,
  EmptyState,
  ErrorState,
  LoadingState,
  Notice,
  ScreenContainer,
} from "@/components/ui";
import { useMySales } from "@/features/sales/api";
import { buildHistory, unconfirmedTotals } from "@/features/sales/sale-model";
import { SaleRow } from "@/features/sales/SalesUi";
import { useSafeBack } from "@/hooks/use-safe-back";
import { useOutbox } from "@/offline/outbox";
import { colors, spacing, typography } from "@/theme";

/** Screen 5 of 6: every sale this operator made, confirmed or still waiting on the phone. */
export default function SalesHistoryScreen() {
  const goBack = useSafeBack("/(tabs)/sales");
  const router = useRouter();
  const { entries } = useOutbox();
  const [reloadToken, setReloadToken] = useState(0);
  const sales = useMySales(reloadToken + entries.length);
  const reload = () => setReloadToken((n) => n + 1);

  const confirmed = sales.state.status === "ready" ? sales.state.data : [];
  const history = buildHistory(confirmed, entries);
  const waiting = unconfirmedTotals(entries, new Set(confirmed.map((s) => s.clientSaleId)));

  return (
    <ScreenContainer
      contentStyle={styles.content}
      refreshControl={<RefreshControl refreshing={sales.isRefreshing} onRefresh={reload} />}
    >
      <BrandHeader onBack={goBack} />
      <Text style={styles.title} accessibilityRole="header">
        My sales
      </Text>

      {waiting.needAttention > 0 ? (
        <Notice
          tone="error"
          message={`${waiting.needAttention} ${waiting.needAttention === 1 ? "sale needs" : "sales need"} your attention. Open Sync status to fix or try again.`}
        />
      ) : waiting.count > 0 ? (
        <Notice
          tone="warning"
          message={`${waiting.count} ${waiting.count === 1 ? "sale is" : "sales are"} waiting to be sent. They are not confirmed yet.`}
        />
      ) : null}

      {sales.state.status === "loading" && history.length === 0 ? (
        <LoadingState message="Loading your sales..." />
      ) : sales.state.status !== "ready" && history.length === 0 ? (
        <ErrorState
          message={sales.state.status === "error" ? sales.state.message : "Not available for your role."}
          onRetry={reload}
        />
      ) : history.length === 0 ? (
        <EmptyState
          icon="receipt-outline"
          title="No sales yet"
          description="Sales you record will appear here."
          actionLabel="New sale"
          onAction={() => router.push("/sell/new")}
        />
      ) : (
        <View style={styles.list}>
          {history.map((item) => (
            <SaleRow key={item.key} item={item} onPress={() => router.push(`/sell/${item.key}`)} />
          ))}
        </View>
      )}
    </ScreenContainer>
  );
}

const styles = StyleSheet.create({
  content: { gap: spacing.md },
  title: { ...typography.h1, color: colors.textPrimary },
  list: { gap: spacing.md },
});
