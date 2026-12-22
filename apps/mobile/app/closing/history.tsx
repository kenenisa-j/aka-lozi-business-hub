import { useState } from "react";
import { Pressable, RefreshControl, Text, View } from "react-native";
import { useRouter } from "expo-router";
import { BrandHeader, Card, DateField, EmptyState, ErrorState, Input, LoadingState, ScreenContainer } from "@/components/ui";
import { useClosings } from "@/features/cash/api";
import { Chips, ClosingBadge, OutcomeBadge, s } from "@/features/cash/CashUi";
import { useSafeBack } from "@/hooks/use-safe-back";
import { formatDate, formatMoney } from "@/lib/format";

const STATUS = [
  { value: null, label: "All" },
  { value: "submitted", label: "Submitted" },
  { value: "accepted", label: "Accepted" },
  { value: "needs_correction", label: "Needs correction" },
  { value: "reopened", label: "Reopened" },
] as const;
const OUTCOME = [
  { value: null, label: "Any result" },
  { value: "balanced", label: "Balanced" },
  { value: "shortage", label: "Shortage" },
  { value: "overage", label: "Overage" },
] as const;

/** Page 9, list: closings with filters for date, person, status and result. */
export default function ClosingHistoryScreen() {
  const goBack = useSafeBack("/closing");
  const router = useRouter();
  const [status, setStatus] = useState<string | null>(null);
  const [outcome, setOutcome] = useState<string | null>(null);
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  const [q, setQ] = useState("");
  const [reload, setReload] = useState(0);
  const list = useClosings({ status: status ?? undefined, outcome: outcome ?? undefined, from: from || undefined, to: to || undefined }, reload);
  const needle = q.trim().toLowerCase();
  const rows = (list.state.status === "ready" ? list.state.data : []).filter((r) => (needle ? r.operatorName.toLowerCase().includes(needle) || r.closingRef.toLowerCase().includes(needle) : true));

  return (
    <ScreenContainer contentStyle={s.content} refreshControl={<RefreshControl refreshing={list.isRefreshing} onRefresh={() => setReload((n) => n + 1)} />}>
      <BrandHeader onBack={goBack} />
      <Text style={s.title} accessibilityRole="header">Closing history</Text>
      <Input label="Search by person or closing number" value={q} onChangeText={setQ} />
      <Chips options={STATUS} value={status} onChange={setStatus} />
      <Chips options={OUTCOME} value={outcome} onChange={setOutcome} />
      <DateField label="From date" value={from} onChange={setFrom} optional />
      <DateField label="To date" value={to} onChange={setTo} optional />
      {list.state.status === "loading" ? (
        <LoadingState message="Loading closings..." />
      ) : list.state.status !== "ready" ? (
        <ErrorState message={list.state.status === "error" ? list.state.message : "Not available."} onRetry={() => setReload((n) => n + 1)} />
      ) : rows.length === 0 ? (
        <EmptyState icon="calendar-outline" title="No closings found" description="Change the filters." />
      ) : (
        <View style={s.list}>
          {rows.map((r) => (
            <Pressable key={r.id} onPress={() => router.push(`/closing/${r.id}`)} accessibilityRole="button">
              <Card variant="outlined">
                <View style={s.rowBetween}>
                  <View style={s.flex}>
                    <Text style={s.name}>{formatDate(r.businessDate)} · {r.operatorName}</Text>
                    <Text style={s.caption}>Sales {formatMoney(r.totalSales ?? "0", "ETB")} · expected {formatMoney(r.expectedCash ?? "0", "ETB")} · counted {formatMoney(r.countedCash ?? "0", "ETB")}</Text>
                    <OutcomeBadge outcome={r.outcome} />
                  </View>
                  <ClosingBadge status={r.status} />
                </View>
              </Card>
            </Pressable>
          ))}
        </View>
      )}
    </ScreenContainer>
  );
}
