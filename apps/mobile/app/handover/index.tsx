import { useState } from "react";
import { Pressable, RefreshControl, Text, View } from "react-native";
import { useRouter } from "expo-router";
import { BrandHeader, Button, Card, EmptyState, ErrorState, LoadingState, Notice, ScreenContainer } from "@/components/ui";
import { useAuth } from "@/features/auth/AuthProvider";
import { useCashSummary } from "@/features/cash/api";
import { queuedHandovers } from "@/features/cash/model";
import { HandoverBadge, Stat, s } from "@/features/cash/CashUi";
import { useSafeBack } from "@/hooks/use-safe-back";
import { formatDate, formatMoney } from "@/lib/format";
import { useConnectivity } from "@/offline/connectivity";
import { useOutbox } from "@/offline/outbox";

/** Page 1: cash collected, handed over, confirmed and still outstanding. */
export default function HandoverHome() {
  const goBack = useSafeBack("/(tabs)/more");
  const router = useRouter();
  const { activeMembership } = useAuth();
  const operator = activeMembership?.role === "sales_operator";
  const { online } = useConnectivity();
  const { entries } = useOutbox();
  const [reload, setReload] = useState(0);
  const summary = useCashSummary(reload + entries.length);
  const waiting = queuedHandovers(entries).length;

  return (
    <ScreenContainer contentStyle={s.content} refreshControl={<RefreshControl refreshing={summary.isRefreshing} onRefresh={() => setReload((n) => n + 1)} />}>
      <BrandHeader onBack={goBack} />
      <Text style={s.title} accessibilityRole="header">Cash handover</Text>
      {operator ? <Button label="Record cash handover" onPress={() => router.push("/handover/new")} /> : null}
      {waiting > 0 ? <Notice tone="warning" message="A handover is saved on this phone and not sent yet. A founder cannot see it, and it is not confirmed." /> : null}
      {!online ? <Notice tone="info" message="You're offline. Showing the figures last saved on this phone." /> : null}
      {summary.state.status === "loading" ? (
        <LoadingState message="Loading cash figures..." />
      ) : summary.state.status !== "ready" ? (
        <ErrorState message={summary.state.status === "error" ? summary.state.message : "Not available for your role."} onRetry={() => setReload((n) => n + 1)} />
      ) : (
        <>
          <View style={s.stats}>
            <Stat label="Cash collected today" value={formatMoney(summary.state.data.collectedToday, "ETB")} />
            <Stat label="Handed over today (declared)" value={formatMoney(summary.state.data.declaredToday, "ETB")} />
            <Stat label="Confirmed received today" value={formatMoney(summary.state.data.confirmedToday, "ETB")} />
            <Stat label="Waiting for confirmation" value={formatMoney(summary.state.data.awaitingConfirmation, "ETB")} onPress={() => router.push("/handover/history?status=submitted")} />
            <Stat label={operator ? "Cash you still hold" : "Outstanding operator cash"} value={formatMoney(summary.state.data.outstanding, "ETB")} onPress={() => router.push("/handover/balances")} />
            <Stat label="Pending handovers" value={String(summary.state.data.pendingCount)} />
            <Stat label="With a problem" value={String(summary.state.data.discrepancyCount)} onPress={() => router.push("/handover/history?status=disputed")} />
          </View>
          <Notice tone="info" message="A handover only counts once a founder confirms the cash they actually received." />
          <Text style={s.section}>Recent activity</Text>
          {summary.state.data.recent.length === 0 ? (
            <EmptyState icon="cash-outline" title="No handovers yet" description={operator ? "Record a handover when you give cash to a founder." : "Handovers from sales operators appear here."} />
          ) : (
            <View style={s.list}>
              {summary.state.data.recent.map((h) => (
                <Pressable key={h.id} onPress={() => router.push(`/handover/${h.id}`)} accessibilityRole="button">
                  <Card variant="outlined">
                    <View style={s.rowBetween}>
                      <View style={s.flex}>
                        <Text style={s.name}>{h.handoverRef} · {formatMoney(h.declaredAmount, "ETB")}</Text>
                        <Text style={s.caption}>{operator ? `To ${h.receivingFounderName}` : h.operatorName} · {formatDate(h.handoverAt)}</Text>
                      </View>
                      <HandoverBadge status={h.status} />
                    </View>
                  </Card>
                </Pressable>
              ))}
            </View>
          )}
        </>
      )}
      <Button label="All handovers" variant="outline" onPress={() => router.push("/handover/history")} />
      <Button label="Outstanding balances" variant="outline" onPress={() => router.push("/handover/balances")} />
      <Button label="Cash reports" variant="ghost" onPress={() => router.push("/handover/report")} />
    </ScreenContainer>
  );
}
