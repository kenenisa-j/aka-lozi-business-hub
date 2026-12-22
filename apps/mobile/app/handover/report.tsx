import { useState } from "react";
import { RefreshControl, Text, View } from "react-native";
import { BrandHeader, Card, DateField, ErrorState, LoadingState, ScreenContainer } from "@/components/ui";
import { useCashReport } from "@/features/cash/api";
import { Chips, Row, s, shiftDays, todayIso } from "@/features/cash/CashUi";
import { useSafeBack } from "@/hooks/use-safe-back";
import { formatMoney } from "@/lib/format";

const PERIODS = [{ value: "daily", label: "Today" }, { value: "weekly", label: "Last 7 days" }, { value: "monthly", label: "Last 30 days" }, { value: "custom", label: "Pick dates" }] as const;

/** Page 8: daily, weekly or monthly cash totals, by operator and by receiving founder. */
export default function HandoverReportScreen() {
  const goBack = useSafeBack("/handover");
  const today = todayIso();
  const [period, setPeriod] = useState<string | null>("weekly");
  const [from, setFrom] = useState(shiftDays(today, -6));
  const [to, setTo] = useState(today);
  const [reload, setReload] = useState(0);
  const range = period === "daily" ? [today, today] : period === "weekly" ? [shiftDays(today, -6), today] : period === "monthly" ? [shiftDays(today, -29), today] : [from, to];
  const report = useCashReport(range[0] as string, range[1] as string, reload);
  return (
    <ScreenContainer contentStyle={s.content} refreshControl={<RefreshControl refreshing={report.isRefreshing} onRefresh={() => setReload((n) => n + 1)} />}>
      <BrandHeader onBack={goBack} />
      <Text style={s.title} accessibilityRole="header">Cash reports</Text>
      <Chips options={PERIODS} value={period} onChange={setPeriod} />
      {period === "custom" ? (<><DateField label="From" value={from} onChange={setFrom} maximumDate={new Date()} /><DateField label="To" value={to} onChange={setTo} maximumDate={new Date()} /></>) : null}
      {report.state.status === "loading" ? (
        <LoadingState message="Loading report..." />
      ) : report.state.status !== "ready" ? (
        <ErrorState message={report.state.status === "error" ? report.state.message : "Not available."} onRetry={() => setReload((n) => n + 1)} />
      ) : (
        <>
          <Card>
            <Row label="Cash collected" value={formatMoney(report.state.data.cashCollected, "ETB")} />
            <Row label="Declared for handover" value={formatMoney(report.state.data.declared, "ETB")} />
            <Row label="Confirmed received" value={formatMoney(report.state.data.confirmedReceived, "ETB")} strong />
            <Row label="Waiting for confirmation" value={formatMoney(report.state.data.pendingConfirmation, "ETB")} />
            <Row label="Disputed" value={formatMoney(report.state.data.disputed, "ETB")} />
            <Row label="Shortages" value={formatMoney(report.state.data.shortages, "ETB")} />
            <Row label="Overages" value={formatMoney(report.state.data.overages, "ETB")} />
            <Row label="Outstanding now" value={formatMoney(report.state.data.outstandingNow, "ETB")} strong />
          </Card>
          <Text style={s.section}>By operator</Text>
          <View style={s.list}>{report.state.data.byOperator.map((o) => (<Card key={o.name} variant="outlined"><Text style={s.name}>{o.name}</Text><Row label="Declared" value={formatMoney(o.declared, "ETB")} /><Row label="Confirmed" value={formatMoney(o.confirmed, "ETB")} /></Card>))}</View>
          {report.state.data.byFounder.length > 0 ? <Text style={s.section}>By receiving founder</Text> : null}
          <View style={s.list}>{report.state.data.byFounder.map((o) => (<Card key={o.name} variant="outlined"><Text style={s.name}>{o.name}</Text><Row label="Declared" value={formatMoney(o.declared, "ETB")} /><Row label="Confirmed" value={formatMoney(o.confirmed, "ETB")} /></Card>))}</View>
        </>
      )}
    </ScreenContainer>
  );
}
