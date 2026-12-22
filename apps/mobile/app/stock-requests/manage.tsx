import { useState } from "react";
import { Pressable, RefreshControl, Text, View } from "react-native";
import { useLocalSearchParams, useRouter } from "expo-router";
import { BrandHeader, Button, EmptyState, ErrorState, Input, LoadingState, Notice, ScreenContainer } from "@/components/ui";
import { useRequests } from "@/features/stock-requests/api";
import { RequestCard, s } from "@/features/stock-requests/StockUi";
import { useSafeBack } from "@/hooks/use-safe-back";
import { useConnectivity } from "@/offline/connectivity";

const FILTERS: ReadonlyArray<{ value: string | null; label: string }> = [
  { value: null, label: "All" },
  { value: "pending", label: "Pending review" },
  { value: "approved", label: "Approved" },
  { value: "partially_approved", label: "Partly approved" },
  { value: "rejected", label: "Rejected" },
  { value: "awaiting_fulfillment", label: "Waiting for supplies" },
  { value: "partially_fulfilled", label: "Partly issued" },
  { value: "fulfilled", label: "Fulfilled" },
  { value: "cancelled", label: "Cancelled" },
];

/** Page 5 of 8: every operator request, with filters and search by number or person. */
export default function ManageRequestsScreen() {
  const goBack = useSafeBack("/stock-requests");
  const router = useRouter();
  const params = useLocalSearchParams<{ status?: string }>();
  const initial = typeof params.status === "string" && FILTERS.some((f) => f.value === params.status) ? params.status : null;
  const [status, setStatus] = useState<string | null>(initial);
  const [q, setQ] = useState("");
  const [reloadToken, setReloadToken] = useState(0);
  const { online } = useConnectivity();
  const requests = useRequests(status, reloadToken);
  const reload = () => setReloadToken((n) => n + 1);

  const needle = q.trim().toLowerCase();
  const all = requests.state.status === "ready" ? requests.state.data : [];
  const rows = all.filter((r) => (needle ? r.requestRef.toLowerCase().includes(needle) || r.requesterName.toLowerCase().includes(needle) : true));

  return (
    <ScreenContainer contentStyle={s.content} refreshControl={<RefreshControl refreshing={requests.isRefreshing} onRefresh={reload} />}>
      <BrandHeader onBack={goBack} />
      <Text style={s.title} accessibilityRole="header">
        All stock requests
      </Text>
      <Input label="Search by request number or person" value={q} onChangeText={setQ} />
      <View style={s.chips}>
        {FILTERS.map((f) => (
          <Pressable
            key={f.label}
            onPress={() => setStatus(f.value)}
            accessibilityRole="button"
            accessibilityState={{ selected: status === f.value }}
            style={[s.chip, status === f.value && s.chipOn]}
          >
            <Text style={[s.chipText, status === f.value && s.chipTextOn]}>{f.label}</Text>
          </Pressable>
        ))}
      </View>
      {!online ? <Notice tone="info" message="You're offline. Showing what was last saved on this phone." /> : null}

      {requests.state.status === "loading" ? (
        <LoadingState message="Loading requests..." />
      ) : requests.state.status !== "ready" ? (
        <ErrorState message={requests.state.status === "error" ? requests.state.message : "Not available for your role."} onRetry={reload} />
      ) : rows.length === 0 ? (
        <EmptyState icon="clipboard-outline" title="No requests found" description="Change the filter or the search." />
      ) : (
        <View style={s.list}>
          {rows.map((r) => (
            <View key={r.id} style={s.list}>
              <RequestCard request={r} showRequester onPress={() => router.push(`/stock-requests/${r.id}`)} />
              {r.status === "pending" ? <Button label={`Review ${r.requestRef}`} variant="outline" onPress={() => router.push(`/stock-requests/review/${r.id}`)} /> : null}
            </View>
          ))}
        </View>
      )}
      <Button label="History of decisions and issues" variant="ghost" onPress={() => router.push("/stock-requests/history")} />
    </ScreenContainer>
  );
}
