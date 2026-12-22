import { useState } from "react";
import { RefreshControl, Text, View } from "react-native";
import { BrandHeader, Card, EmptyState, ErrorState, LoadingState, Notice, ScreenContainer } from "@/components/ui";
import { useBalances } from "@/features/cash/api";
import { Row, s } from "@/features/cash/CashUi";
import { useSafeBack } from "@/hooks/use-safe-back";
import { formatMoney } from "@/lib/format";

/** Page 7: who holds how much cash. Pending handovers are shown apart and never counted as received. */
export default function BalancesScreen() {
  const goBack = useSafeBack("/handover");
  const [reload, setReload] = useState(0);
  const balances = useBalances(reload);
  return (
    <ScreenContainer contentStyle={s.content} refreshControl={<RefreshControl refreshing={balances.isRefreshing} onRefresh={() => setReload((n) => n + 1)} />}>
      <BrandHeader onBack={goBack} />
      <Text style={s.title} accessibilityRole="header">Outstanding cash</Text>
      <Notice tone="info" message="Outstanding = cash collected from sales, minus cash a founder has confirmed receiving, plus or minus any adjustment a founder authorized. A handover waiting for confirmation is not deducted." />
      {balances.state.status === "loading" ? (
        <LoadingState message="Loading balances..." />
      ) : balances.state.status !== "ready" ? (
        <ErrorState message={balances.state.status === "error" ? balances.state.message : "Not available."} onRetry={() => setReload((n) => n + 1)} />
      ) : balances.state.data.balances.length === 0 ? (
        <EmptyState icon="cash-outline" title="No cash recorded yet" description="Balances appear after a cash sale." />
      ) : (
        <View style={s.list}>
          {balances.state.data.balances.map((b) => (
            <Card key={b.operatorId}>
              <Text style={s.name}>{b.operatorName}</Text>
              <Row label="Cash collected" value={formatMoney(b.cashCollected, "ETB")} />
              <Row label="Confirmed received by founders" value={formatMoney(b.confirmedReceived, "ETB")} />
              <Row label="Submitted, waiting for confirmation" value={formatMoney(b.pendingConfirmation, "ETB")} />
              <Row label="Disputed" value={formatMoney(b.disputed, "ETB")} />
              <Row label="Authorized adjustments" value={formatMoney(b.adjustments, "ETB")} />
              <Row label="Still held by the operator" value={formatMoney(b.outstanding, "ETB")} strong />
              {b.unresolvedShortfall !== "0.00" ? <Text style={s.problem}>Unresolved shortfall from partly confirmed handovers: {formatMoney(b.unresolvedShortfall, "ETB")}</Text> : null}
            </Card>
          ))}
        </View>
      )}
    </ScreenContainer>
  );
}
