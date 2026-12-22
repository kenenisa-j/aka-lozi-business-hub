import { useState } from "react";
import { Pressable, RefreshControl, Text, View } from "react-native";
import { useRouter } from "expo-router";
import { Badge, BrandHeader, Card, EmptyState, ErrorState, Input, LoadingState, ScreenContainer } from "@/components/ui";
import { useRequestHistory } from "@/features/stock-requests/api";
import { s } from "@/features/stock-requests/StockUi";
import { useSafeBack } from "@/hooks/use-safe-back";
import { formatDateTime } from "@/lib/format";

const KINDS: ReadonlyArray<{ value: string | null; label: string }> = [
  { value: null, label: "Everything" },
  { value: "submitted", label: "Submitted" },
  { value: "approved", label: "Approved" },
  { value: "partially_approved", label: "Partly approved" },
  { value: "rejected", label: "Rejected" },
  { value: "fulfilled", label: "Supplies issued" },
  { value: "received", label: "Receipt confirmed" },
  { value: "cancelled", label: "Cancelled" },
];

/** Page 8 of 8: a read-only record of everything that happened to requests. */
export default function RequestHistoryScreen() {
  const goBack = useSafeBack("/stock-requests");
  const router = useRouter();
  const [kind, setKind] = useState<string | null>(null);
  const [q, setQ] = useState("");
  const [reloadToken, setReloadToken] = useState(0);
  const history = useRequestHistory(kind, reloadToken);
  const reload = () => setReloadToken((n) => n + 1);
  const needle = q.trim().toLowerCase();
  const events = (history.state.status === "ready" ? history.state.data : []).filter((e) =>
    needle ? e.requestRef.toLowerCase().includes(needle) || e.requesterName.toLowerCase().includes(needle) || e.actorName.toLowerCase().includes(needle) : true,
  );

  return (
    <ScreenContainer contentStyle={s.content} refreshControl={<RefreshControl refreshing={history.isRefreshing} onRefresh={reload} />}>
      <BrandHeader onBack={goBack} />
      <Text style={s.title} accessibilityRole="header">
        Request history
      </Text>
      <Input label="Search by request number or person" value={q} onChangeText={setQ} />
      <View style={s.chips}>
        {KINDS.map((k) => (
          <Pressable key={k.label} onPress={() => setKind(k.value)} accessibilityRole="button" accessibilityState={{ selected: kind === k.value }} style={[s.chip, kind === k.value && s.chipOn]}>
            <Text style={[s.chipText, kind === k.value && s.chipTextOn]}>{k.label}</Text>
          </Pressable>
        ))}
      </View>
      {history.state.status === "loading" ? (
        <LoadingState message="Loading history..." />
      ) : history.state.status !== "ready" ? (
        <ErrorState message={history.state.status === "error" ? history.state.message : "Not available for your role."} onRetry={reload} />
      ) : events.length === 0 ? (
        <EmptyState icon="time-outline" title="Nothing here yet" description="Decisions, issues and cancellations appear here." />
      ) : (
        <View style={s.list}>
          {events.map((e) => (
            <Pressable key={e.id} onPress={() => router.push(`/stock-requests/${e.requestId}`)} accessibilityRole="button">
              <Card variant="outlined">
                <View style={s.rowBetween}>
                  <View style={s.flex}>
                    <Text style={s.name}>
                      {e.requestRef} · {e.requesterName}
                    </Text>
                    <Text style={s.caption}>
                      {formatDateTime(e.createdAt)} · {e.actorName}
                    </Text>
                  </View>
                  <Badge label={e.label} tone={e.action === "rejected" || e.action === "cancelled" ? "danger" : e.action === "fulfilled" || e.action === "approved" || e.action === "received" ? "success" : "neutral"} />
                </View>
              </Card>
            </Pressable>
          ))}
        </View>
      )}
    </ScreenContainer>
  );
}
