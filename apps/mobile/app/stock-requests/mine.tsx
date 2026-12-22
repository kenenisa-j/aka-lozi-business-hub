import { useState } from "react";
import { Pressable, RefreshControl, Text, View } from "react-native";
import { useLocalSearchParams, useRouter } from "expo-router";
import { BrandHeader, Card, EmptyState, ErrorState, LoadingState, ScreenContainer } from "@/components/ui";
import { useLoadRequestDraft, useRequests } from "@/features/stock-requests/api";
import { useRequestDraft } from "@/features/stock-requests/draft-store";
import { buildMine, matchesMine, summarizeItems, type MineFilter } from "@/features/stock-requests/model";
import { MineBadge, RequestCard, s } from "@/features/stock-requests/StockUi";
import { useSafeBack } from "@/hooks/use-safe-back";
import { formatDate } from "@/lib/format";
import { useOutbox } from "@/offline/outbox";

const FILTERS: ReadonlyArray<{ value: MineFilter; label: string }> = [
  { value: "all", label: "All" },
  { value: "pending", label: "Pending" },
  { value: "approved", label: "Approved" },
  { value: "partially_approved", label: "Partly approved" },
  { value: "rejected", label: "Rejected" },
  { value: "fulfilled", label: "Fulfilled" },
];

const KNOWN = new Set<string>([...FILTERS.map((f) => f.value), "awaiting_fulfillment"]);

/** Page 3 of 8: the operator's own requests, including ones still on this phone. */
export default function MyRequestsScreen() {
  const goBack = useSafeBack("/stock-requests");
  const router = useRouter();
  const params = useLocalSearchParams<{ status?: string }>();
  const initial = typeof params.status === "string" && KNOWN.has(params.status) ? (params.status as MineFilter) : "all";
  const [filter, setFilter] = useState<MineFilter>(initial);
  const [reloadToken, setReloadToken] = useState(0);
  useLoadRequestDraft();
  const { draft } = useRequestDraft();
  const { entries } = useOutbox();
  const requests = useRequests(null, reloadToken + entries.length);
  const reload = () => setReloadToken((n) => n + 1);

  const server = requests.state.status === "ready" ? requests.state.data : [];
  const items = buildMine(server, entries, draft).filter((i) => matchesMine(i, filter));

  return (
    <ScreenContainer contentStyle={s.content} refreshControl={<RefreshControl refreshing={requests.isRefreshing} onRefresh={reload} />}>
      <BrandHeader onBack={goBack} />
      <Text style={s.title} accessibilityRole="header">
        My requests
      </Text>
      <View style={s.chips}>
        {FILTERS.map((f) => (
          <Pressable
            key={f.value}
            onPress={() => setFilter(f.value)}
            accessibilityRole="button"
            accessibilityState={{ selected: filter === f.value }}
            style={[s.chip, filter === f.value && s.chipOn]}
          >
            <Text style={[s.chipText, filter === f.value && s.chipTextOn]}>{f.label}</Text>
          </Pressable>
        ))}
        {filter === "awaiting_fulfillment" ? (
          <View style={[s.chip, s.chipOn]}>
            <Text style={[s.chipText, s.chipTextOn]}>Waiting for supplies</Text>
          </View>
        ) : null}
      </View>

      {requests.state.status === "loading" && items.length === 0 ? (
        <LoadingState message="Loading your requests..." />
      ) : requests.state.status === "error" && items.length === 0 ? (
        <ErrorState message={requests.state.message} onRetry={reload} />
      ) : items.length === 0 ? (
        <EmptyState
          icon="clipboard-outline"
          title="No requests here"
          description="Change the filter, or ask the founders for supplies."
          actionLabel="New stock request"
          onAction={() => router.push("/stock-requests/new")}
        />
      ) : (
        <View style={s.list}>
          {items.map((item) =>
            item.kind === "server" ? (
              <RequestCard key={item.key} request={item.request} onPress={() => router.push(`/stock-requests/${item.request.id}`)} />
            ) : (
              <Pressable
                key={item.key}
                onPress={() => router.push(item.kind === "draft" ? "/stock-requests/new" : `/stock-requests/${item.key}`)}
                accessibilityRole="button"
              >
                <Card variant="outlined">
                  <View style={s.rowBetween}>
                    <View style={s.flex}>
                      <Text style={s.name}>{item.kind === "draft" ? "Draft" : "New request"}</Text>
                      <Text style={s.muted}>
                        {item.kind === "draft"
                          ? summarizeItems(item.draft.items.map((l) => ({ name: l.name, unit: l.unit, requested: l.quantity || "?", approved: null, issued: "0" })))
                          : `${item.queued.body.items.length} ${item.queued.body.items.length === 1 ? "item" : "items"}: ${item.queued.body.reason}`}
                      </Text>
                      <Text style={s.caption}>
                        {formatDate(item.date)} · {item.kind === "draft" ? "Not sent yet" : "Saved on this phone, not confirmed"}
                      </Text>
                    </View>
                    <MineBadge item={item} />
                  </View>
                </Card>
              </Pressable>
            ),
          )}
        </View>
      )}
    </ScreenContainer>
  );
}
