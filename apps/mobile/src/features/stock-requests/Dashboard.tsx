import { useState, type ReactNode } from "react";
import { Alert, RefreshControl, Text, View } from "react-native";
import { useRouter } from "expo-router";
import { Button, Card, EmptyState, ErrorState, LoadingState, Notice, ScreenContainer } from "@/components/ui";
import { useAuth } from "@/features/auth/AuthProvider";
import { useLoadRequestDraft, useRequestSummary } from "@/features/stock-requests/api";
import { requestDraftStore, useRequestDraft } from "@/features/stock-requests/draft-store";
import { queuedRequest, waitingLabel } from "@/features/stock-requests/model";
import { RequestCard, Stat, s, useOpenRequest } from "@/features/stock-requests/StockUi";
import { formatDate } from "@/lib/format";
import { useConnectivity } from "@/offline/connectivity";
import { useOutbox } from "@/offline/outbox";

/** Page 1: the request counts and a prominent New Stock Request button. Operators see their own; founders see the business. */
export function StockRequestDashboard({ header }: { header: ReactNode }) {
  const router = useRouter();
  const open = useOpenRequest();
  const { activeMembership } = useAuth();
  const operator = activeMembership?.role === "sales_operator";
  useLoadRequestDraft();
  const { draft } = useRequestDraft();
  const { online } = useConnectivity();
  const { entries } = useOutbox();
  const [reloadToken, setReloadToken] = useState(0);
  const summary = useRequestSummary(reloadToken + entries.length);
  const reload = () => setReloadToken((n) => n + 1);
  const waiting = entries.flatMap((e) => (queuedRequest(e) ? [e] : []));
  const stuck = waiting.filter((e) => e.status === "conflict" || e.status === "failed").length;

  const discard = () =>
    Alert.alert("Discard this draft?", "The request you were preparing on this phone will be removed.", [
      { text: "Keep", style: "cancel" },
      { text: "Discard", style: "destructive", onPress: () => requestDraftStore.clear() },
    ]);

  const list = operator ? "/stock-requests/mine" : "/stock-requests/manage";

  return (
    <ScreenContainer contentStyle={s.content} refreshControl={<RefreshControl refreshing={summary.isRefreshing} onRefresh={reload} />}>
      {header}

      {operator ? (
        <>
          <Button label="New Stock Request" onPress={() => router.push("/stock-requests/new")} />
          {draft && draft.items.length > 0 ? (
            <Card variant="muted">
              <Text style={s.name}>Draft on this phone</Text>
              <Text style={s.muted}>
                {draft.items.length} {draft.items.length === 1 ? "item" : "items"} · {formatDate(draft.requestDate)}. Not sent yet, the founders cannot see it.
              </Text>
              <View style={[s.rowBetween, { alignItems: "center" }]}>
                <View style={s.flex}>
                  <Button label="Continue" onPress={() => router.push("/stock-requests/new")} />
                </View>
                <View style={s.flex}>
                  <Button label="Discard" variant="outline" onPress={discard} />
                </View>
              </View>
            </Card>
          ) : null}
        </>
      ) : (
        <Button label="Review requests" onPress={() => router.push("/stock-requests/manage")} />
      )}

      {waiting.length > 0 ? (
        <Notice
          tone={stuck > 0 ? "warning" : "info"}
          message={
            stuck > 0
              ? `${stuck} ${stuck === 1 ? "request needs" : "requests need"} your attention. Open Sync status to see why.`
              : `${waiting.length} ${waiting.length === 1 ? "request is" : "requests are"} saved on this phone and will be sent when you are online.`
          }
        />
      ) : null}
      {!online ? <Notice tone="info" message="You're offline. Showing the figures last saved on this phone." /> : null}

      {summary.state.status === "loading" ? (
        <LoadingState message="Loading requests..." />
      ) : summary.state.status !== "ready" ? (
        <ErrorState message={summary.state.status === "error" ? summary.state.message : "Stock requests aren't available for your role."} onRetry={reload} />
      ) : (
        <>
          <Text style={s.section}>{summary.state.data.scope === "mine" ? "My requests" : "All requests"}</Text>
          <View style={s.stats}>
            <Stat label="Waiting for approval" value={String(summary.state.data.counts.pending)} onPress={() => router.push(`${list}?status=pending`)} />
            <Stat label="Approved" value={String(summary.state.data.counts.approved)} onPress={() => router.push(`${list}?status=approved`)} />
            <Stat label="Partly approved" value={String(summary.state.data.counts.partiallyApproved)} onPress={() => router.push(`${list}?status=partially_approved`)} />
            <Stat label="Waiting for supplies" value={String(summary.state.data.counts.awaitingFulfillment)} onPress={() => router.push(`${list}?status=awaiting_fulfillment`)} />
            <Stat label="Fulfilled" value={String(summary.state.data.counts.fulfilled)} onPress={() => router.push(`${list}?status=fulfilled`)} />
            <Stat label="Rejected" value={String(summary.state.data.counts.rejected)} onPress={() => router.push(`${list}?status=rejected`)} />
          </View>
          {summary.state.data.counts.awaitingConfirmation > 0 ? (
            <Notice
              tone="warning"
              message={
                operator
                  ? `${summary.state.data.counts.awaitingConfirmation} ${summary.state.data.counts.awaitingConfirmation === 1 ? "request has" : "requests have"} supplies waiting for you to confirm receipt.`
                  : `${summary.state.data.counts.awaitingConfirmation} issued ${summary.state.data.counts.awaitingConfirmation === 1 ? "request is" : "requests are"} not yet confirmed by the operator.`
              }
            />
          ) : null}
          {!operator && summary.state.data.counts.pending > 0 ? (
            <Notice
              tone="info"
              message={`${summary.state.data.counts.pending} waiting for a decision${summary.state.data.counts.urgentPending > 0 ? `, ${summary.state.data.counts.urgentPending} urgent` : ""}. The oldest has waited ${waitingLabel(summary.state.data.oldestPendingSince)}.`}
            />
          ) : null}

          <View style={s.rowBetween}>
            <Text style={s.section}>Recent activity</Text>
            <Text style={s.caption} onPress={() => router.push("/stock-requests/history")} accessibilityRole="link">
              See history
            </Text>
          </View>
          {summary.state.data.recent.length === 0 ? (
            <EmptyState icon="clipboard-outline" title="No requests yet" description={operator ? "Ask the founders for supplies with New Stock Request." : "Requests from sales operators appear here."} />
          ) : (
            <View style={s.list}>
              {summary.state.data.recent.map((r) => (
                <RequestCard key={r.id} request={r} showRequester={!operator} onPress={() => open(r.id)} />
              ))}
            </View>
          )}
          <Button label={operator ? "All my requests" : "All requests"} variant="outline" onPress={() => router.push(list)} />
        </>
      )}
    </ScreenContainer>
  );
}
