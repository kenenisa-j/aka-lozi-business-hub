import { useState } from "react";
import { Pressable, RefreshControl, Text, View } from "react-native";
import { useLocalSearchParams, useRouter } from "expo-router";
import { BrandHeader, Card, EmptyState, ErrorState, Input, LoadingState, ScreenContainer } from "@/components/ui";
import { useAuth } from "@/features/auth/AuthProvider";
import { useHandovers } from "@/features/cash/api";
import { queuedHandovers, SYNC_LABELS, syncStateOf } from "@/features/cash/model";
import { Chips, HandoverBadge, s } from "@/features/cash/CashUi";
import { useSafeBack } from "@/hooks/use-safe-back";
import { formatDate, formatMoney } from "@/lib/format";
import { useOutbox } from "@/offline/outbox";

const STATUS = [
  { value: null, label: "All" }, { value: "draft", label: "Draft" }, { value: "submitted", label: "Submitted" }, { value: "confirmed", label: "Confirmed" },
  { value: "partially_confirmed", label: "Partly confirmed" }, { value: "disputed", label: "Disputed" }, { value: "cancelled", label: "Cancelled" },
] as const;

/** Pages 3 and 5: handovers with filters. Operators see their own; founders see all and can search. */
export default function HandoverHistoryScreen() {
  const goBack = useSafeBack("/handover");
  const router = useRouter();
  const params = useLocalSearchParams<{ status?: string }>();
  const { activeMembership } = useAuth();
  const operator = activeMembership?.role === "sales_operator";
  const [status, setStatus] = useState<string | null>(typeof params.status === "string" && STATUS.some((x) => x.value === params.status) ? params.status : null);
  const [q, setQ] = useState("");
  const [reload, setReload] = useState(0);
  const { entries } = useOutbox();
  const list = useHandovers(status, reload + entries.length);
  const needle = q.trim().toLowerCase();
  const rows = (list.state.status === "ready" ? list.state.data : []).filter((h) => (needle ? h.handoverRef.toLowerCase().includes(needle) || h.operatorName.toLowerCase().includes(needle) : true));
  const knownIds = new Set(rows.map((r) => r.clientHandoverId));
  const waiting = operator && (status === null || status === "submitted") ? queuedHandovers(entries).filter((w) => !knownIds.has(w.id)) : [];

  return (
    <ScreenContainer contentStyle={s.content} refreshControl={<RefreshControl refreshing={list.isRefreshing} onRefresh={() => setReload((n) => n + 1)} />}>
      <BrandHeader onBack={goBack} />
      <Text style={s.title} accessibilityRole="header">{operator ? "My handovers" : "All handovers"}</Text>
      {!operator ? <Input label="Search by number or person" value={q} onChangeText={setQ} /> : null}
      <Chips options={STATUS} value={status} onChange={setStatus} />
      {waiting.map((w) => (
        <Card key={w.id} variant="outlined">
          <View style={s.rowBetween}>
            <View style={s.flex}>
              <Text style={s.name}>{formatMoney(String(w.body.amount), "ETB")} · not sent yet</Text>
              <Text style={s.caption}>Saved on this phone. Not confirmed.{w.message ? ` ${w.message}` : ""}</Text>
            </View>
            <Text style={s.caption}>{SYNC_LABELS[syncStateOf(w.status)]}</Text>
          </View>
        </Card>
      ))}
      {list.state.status === "loading" ? (
        <LoadingState message="Loading handovers..." />
      ) : list.state.status !== "ready" ? (
        <ErrorState message={list.state.status === "error" ? list.state.message : "Not available."} onRetry={() => setReload((n) => n + 1)} />
      ) : rows.length === 0 && waiting.length === 0 ? (
        <EmptyState icon="cash-outline" title="No handovers found" description="Change the filter." />
      ) : (
        <View style={s.list}>
          {rows.map((h) => (
            <Pressable key={h.id} onPress={() => router.push(`/handover/${h.id}`)} accessibilityRole="button">
              <Card variant="outlined">
                <View style={s.rowBetween}>
                  <View style={s.flex}>
                    <Text style={s.name}>{h.handoverRef} · {formatMoney(h.declaredAmount, "ETB")}</Text>
                    <Text style={s.caption}>{operator ? `To ${h.receivingFounderName}` : `${h.operatorName} → ${h.receivingFounderName}`} · {formatDate(h.handoverAt)}</Text>
                    {h.receivedAmount !== null ? <Text style={s.caption}>Received {formatMoney(h.receivedAmount, "ETB")}{h.unconfirmedAmount !== "0.00" ? ` · not confirmed ${formatMoney(h.unconfirmedAmount, "ETB")}` : ""}</Text> : <Text style={s.caption}>Not confirmed yet</Text>}
                  </View>
                  <HandoverBadge status={h.status} />
                </View>
              </Card>
            </Pressable>
          ))}
        </View>
      )}
    </ScreenContainer>
  );
}
