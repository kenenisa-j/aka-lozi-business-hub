import { useState } from "react";
import { Pressable, RefreshControl, Text, View } from "react-native";
import { useRouter } from "expo-router";
import { BrandHeader, Button, Card, EmptyState, ErrorState, LoadingState, Notice, ScreenContainer } from "@/components/ui";
import { useAuth } from "@/features/auth/AuthProvider";
import { useClosingOverview, useDayPreview, useLoadCashDrafts } from "@/features/cash/api";
import { closingDrafts } from "@/features/cash/drafts";
import { OUTCOME_LABELS, queuedClosings } from "@/features/cash/model";
import { ClosingBadge, Row, Stat, s, todayIso } from "@/features/cash/CashUi";
import { useSafeBack } from "@/hooks/use-safe-back";
import { formatDate, formatMoney } from "@/lib/format";
import { useConnectivity } from "@/offline/connectivity";
import { useOutbox } from "@/offline/outbox";

/** Page 1: the day at a glance. Operators see their own day; founders see every operator. */
export default function ClosingHome() {
  const goBack = useSafeBack("/(tabs)/more");
  const { activeMembership } = useAuth();
  const operator = activeMembership?.role === "sales_operator";
  return operator ? <OperatorDay goBack={goBack} /> : <FounderOverview goBack={goBack} />;
}

function OperatorDay({ goBack }: { goBack: () => void }) {
  const router = useRouter();
  const { state } = useAuth();
  const { online } = useConnectivity();
  const { entries } = useOutbox();
  useLoadCashDrafts();
  const { draft } = closingDrafts.useDraft();
  const date = todayIso();
  const [reload, setReload] = useState(0);
  const day = useDayPreview(date, reload + entries.length);
  const name = state.status === "signedIn" ? state.account.profile?.fullName ?? "" : "";
  const waiting = queuedClosings(entries).length;

  return (
    <ScreenContainer contentStyle={s.content} refreshControl={<RefreshControl refreshing={day.isRefreshing} onRefresh={() => setReload((n) => n + 1)} />}>
      <BrandHeader onBack={goBack} />
      <Text style={s.title} accessibilityRole="header">Daily closing</Text>
      <Text style={s.muted}>{formatDate(date)} · {name}</Text>
      {!online ? <Notice tone="info" message="You're offline. Showing the figures last saved on this phone." /> : null}
      {waiting > 0 ? <Notice tone="warning" message="A closing is saved on this phone and not sent yet. It is not submitted until AKA LOZI confirms it." /> : null}

      {day.state.status === "loading" ? (
        <LoadingState message="Loading today's sales..." />
      ) : day.state.status !== "ready" ? (
        <ErrorState message={day.state.status === "error" ? day.state.message : "Not available."} onRetry={() => setReload((n) => n + 1)} />
      ) : (
        <>
          <View style={s.stats}>
            <Stat label="Total sales" value={formatMoney(day.state.data.figures.totalSales, "ETB")} />
            <Stat label="Completed sales" value={String(day.state.data.figures.salesCount)} />
            <Stat label="Cash" value={formatMoney(day.state.data.figures.cashSales, "ETB")} />
            <Stat label="Bank transfer" value={formatMoney(day.state.data.figures.transferSales, "ETB")} />
            <Stat label="Mobile money" value={formatMoney(day.state.data.figures.mobileSales, "ETB")} />
            <Stat label="Voided" value={formatMoney(day.state.data.figures.voidedTotal, "ETB")} />
          </View>
          <Card>
            <Row label="Expected cash in hand" value={formatMoney(day.state.data.figures.expectedCash, "ETB")} strong />
            <Row label="Returns" value="Not recorded yet" />
            <Row label="Status" value={day.state.data.closing ? day.state.data.closing.status.replace(/_/g, " ") : draft?.businessDate === date ? "draft on this phone" : "not started"} />
            {day.state.data.closing?.outcome ? <Row label="Result" value={OUTCOME_LABELS[day.state.data.closing.outcome] ?? ""} /> : null}
          </Card>
          <Button
            label={day.state.data.closing && day.state.data.closing.status !== "draft" && !["needs_correction", "reopened"].includes(day.state.data.closing.status) ? "View today's closing" : draft?.businessDate === date || day.state.data.closing ? "Continue closing" : "Start daily closing"}
            onPress={() => router.push(day.state.status === "ready" && day.state.data.closing && !["draft", "needs_correction", "reopened"].includes(day.state.data.closing.status) ? `/closing/${day.state.data.closing.id}` : "/closing/prepare")}
          />
        </>
      )}
      <Button label="My closing history" variant="outline" onPress={() => router.push("/closing/history")} />
    </ScreenContainer>
  );
}

function FounderOverview({ goBack }: { goBack: () => void }) {
  const router = useRouter();
  const [reload, setReload] = useState(0);
  const date = todayIso();
  const overview = useClosingOverview(date, reload);
  return (
    <ScreenContainer contentStyle={s.content} refreshControl={<RefreshControl refreshing={overview.isRefreshing} onRefresh={() => setReload((n) => n + 1)} />}>
      <BrandHeader onBack={goBack} />
      <Text style={s.title} accessibilityRole="header">Daily closings</Text>
      <Text style={s.muted}>{formatDate(date)}</Text>
      {overview.state.status === "loading" ? (
        <LoadingState message="Loading closings..." />
      ) : overview.state.status !== "ready" ? (
        <ErrorState message={overview.state.status === "error" ? overview.state.message : "Not available for your role."} onRetry={() => setReload((n) => n + 1)} />
      ) : (
        <>
          {overview.state.data.awaitingReview > 0 ? <Notice tone="warning" message={`${overview.state.data.awaitingReview} closing${overview.state.data.awaitingReview === 1 ? " is" : "s are"} waiting for your review.`} /> : null}
          {overview.state.data.operators.length === 0 ? (
            <EmptyState icon="calendar-outline" title="No sales operators yet" description="Invite a sales operator under More." />
          ) : (
            <View style={s.list}>
              {overview.state.data.operators.map((o) => (
                <Pressable key={o.operatorId} accessibilityRole="button" onPress={() => (o.closingId ? router.push(`/closing/${o.closingId}`) : undefined)}>
                  <Card variant="outlined">
                    <View style={s.rowBetween}>
                      <View style={s.flex}>
                        <Text style={s.name}>{o.operatorName}</Text>
                        <Text style={s.caption}>Sales {formatMoney(o.totalSales, "ETB")}{o.cashDifference && o.cashDifference !== "0.00" ? ` · difference ${o.cashDifference}` : ""}</Text>
                      </View>
                      <ClosingBadge status={o.status} />
                    </View>
                  </Card>
                </Pressable>
              ))}
            </View>
          )}
        </>
      )}
      <Button label="All closings" variant="outline" onPress={() => router.push("/closing/history")} />
    </ScreenContainer>
  );
}
