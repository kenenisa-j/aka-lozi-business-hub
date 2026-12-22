import { useState } from "react";
import { Alert, Text, View } from "react-native";
import { useLocalSearchParams, useRouter } from "expo-router";
import { Badge, BrandHeader, Button, Card, EmptyState, ErrorState, Input, LoadingState, Notice, ScreenContainer } from "@/components/ui";
import { useAuth } from "@/features/auth/AuthProvider";
import { describeStockError, stockPaths, useRequest, useRequestableItems } from "@/features/stock-requests/api";
import {
  SYNC_LABELS,
  findQueuedRequest,
  syncStateOf,
  type DetailFulfillment,
  type RequestDetail,
} from "@/features/stock-requests/model";
import { Row, StageBadge, s } from "@/features/stock-requests/StockUi";
import { useSafeBack } from "@/hooks/use-safe-back";
import { formatDate, formatDateTime } from "@/lib/format";
import { outbox, useOutbox } from "@/offline/outbox";

/** Page 4 of 8: the whole record of one request, with the actions this person may take. */
export default function RequestDetailsScreen() {
  const goBack = useSafeBack("/stock-requests");
  const { requestId } = useLocalSearchParams<{ requestId: string }>();
  const id = typeof requestId === "string" ? requestId : "";
  return id.startsWith("local-") ? <WaitingRequest clientRequestId={id.slice(6)} goBack={goBack} /> : <ServerRequest requestId={id} goBack={goBack} />;
}

function WaitingRequest({ clientRequestId, goBack }: { clientRequestId: string; goBack: () => void }) {
  const router = useRouter();
  const { entries } = useOutbox();
  const items = useRequestableItems(0);
  const q = findQueuedRequest(entries, clientRequestId);
  if (!q) {
    return (
      <ScreenContainer>
        <BrandHeader onBack={goBack} />
        <EmptyState icon="checkmark-circle-outline" title="Not waiting any more" description="This request is no longer only on this phone. Check My requests." actionLabel="My requests" onAction={() => router.replace("/stock-requests/mine")} />
      </ScreenContainer>
    );
  }
  const names = new Map((items.state.status === "ready" ? items.state.data : []).map((i) => [i.id, i.name]));
  const state = syncStateOf(q.status);
  const remove = () =>
    Alert.alert("Remove this request?", "It has not reached the founders. If you remove it, it is lost.", [
      { text: "Keep it", style: "cancel" },
      { text: "Remove request", style: "destructive", onPress: () => { outbox.discard(q.entryId); goBack(); } },
    ]);
  return (
    <ScreenContainer contentStyle={s.content}>
      <BrandHeader onBack={goBack} />
      <Text style={s.title} accessibilityRole="header">
        Request on this phone
      </Text>
      <Badge label={SYNC_LABELS[state]} tone={state === "waiting" ? "warning" : "danger"} />
      {state === "waiting" ? (
        <Notice tone="warning" message="Not sent yet. The founders cannot see it. It is sent automatically when you are online." />
      ) : (
        <Notice tone="error" message={q.message ?? "AKA LOZI could not accept this request. It was kept here so nothing is lost."} />
      )}
      <Card>
        <Row label="Date" value={formatDate(q.body.requestDate)} />
        <Row label="How urgent" value={q.body.priority === "urgent" ? "Urgent" : "Normal"} />
        <Row label="Reason" value={q.body.reason} />
        {q.body.notes ? <Row label="Notes" value={q.body.notes} /> : null}
      </Card>
      <Text style={s.section}>Items requested</Text>
      <Card>
        {q.body.items.map((i) => (
          <Row key={i.inventoryItemId} label={names.get(i.inventoryItemId) ?? "Item"} value={`${i.quantity} ${i.unit}`} />
        ))}
      </Card>
      {state !== "waiting" ? (
        <>
          <Button label="Try sending again" onPress={() => outbox.retry(q.entryId)} />
          <Button label="Remove this request" variant="outline" onPress={remove} />
        </>
      ) : null}
      <Button label="Sync status" variant="ghost" onPress={() => router.push("/sync")} />
    </ScreenContainer>
  );
}

function ServerRequest({ requestId, goBack }: { requestId: string; goBack: () => void }) {
  const router = useRouter();
  const { activeMembership, authorizedRequest } = useAuth();
  const [reload, setReload] = useState(0);
  const request = useRequest(requestId, reload);
  const [reason, setReason] = useState("");
  const [cancelling, setCancelling] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const operator = activeMembership?.role === "sales_operator";
  const founder = activeMembership?.role === "partner";
  const businessId = activeMembership?.businessId ?? null;

  if (request.state.status === "loading") {
    return (<ScreenContainer><BrandHeader onBack={goBack} /><LoadingState message="Loading request..." /></ScreenContainer>);
  }
  if (request.state.status !== "ready") {
    return (<ScreenContainer><BrandHeader onBack={goBack} /><ErrorState message={request.state.status === "error" ? request.state.message : "Not available for your role."} onRetry={() => setReload((n) => n + 1)} /></ScreenContainer>);
  }
  const r: RequestDetail = request.state.data;
  const stale = request.state.status === "ready" && request.isRefreshing;

  const post = async (key: string, path: string, body: Record<string, unknown>) => {
    setBusy(key);
    setError(null);
    try {
      await authorizedRequest(path, { method: "POST", body });
      setCancelling(false);
      setReason("");
      setReload((n) => n + 1);
    } catch (caught) {
      setError(describeStockError(caught));
    } finally {
      setBusy(null);
    }
  };
  const cancel = () => {
    if (!businessId) return;
    if (reason.trim().length < 3) return setError("Say why this request is cancelled.");
    void post("cancel", stockPaths.cancel(businessId, r.id), { reason: reason.trim() });
  };
  const confirm = (f: DetailFulfillment) => {
    if (!businessId) return;
    void post(`confirm-${f.id}`, stockPaths.confirm(businessId, r.id, f.id), {});
  };

  const canIssue = founder && ["approved", "partially_approved", "partially_fulfilled"].includes(r.status) && r.items.some((i) => i.outstanding && i.outstanding !== "0.000" && Number(i.outstanding) > 0);
  const issued = r.items.some((i) => Number(i.issued) > 0);
  const canCancel = operator ? r.status === "pending" || r.status === "draft" : founder && (r.status === "pending" || ((r.status === "approved" || r.status === "partially_approved") && !issued));

  return (
    <ScreenContainer contentStyle={s.content} keyboardAware>
      <BrandHeader onBack={goBack} />
      <Text style={s.title} accessibilityRole="header">
        {r.requestRef}
      </Text>
      <StageBadge stage={r.stage} />
      {stale ? <Text style={s.caption}>Updating...</Text> : null}

      <Card>
        <Row label="Requested by" value={r.requesterName} />
        <Row label="Request date" value={formatDate(r.requestDate)} />
        {r.submittedAt ? <Row label="Submitted" value={formatDateTime(r.submittedAt)} /> : null}
        <Row label="How urgent" value={r.priority === "urgent" ? "Urgent" : "Normal"} />
        <Row label="Reason" value={r.reason} />
        {r.notes ? <Row label="Notes" value={r.notes} /> : null}
      </Card>

      {r.decision ? (
        <Notice
          tone={r.decision.decision === "rejected" ? "error" : r.decision.decision === "approved" ? "success" : "warning"}
          message={`${r.decision.decision === "rejected" ? "Rejected" : r.decision.decision === "approved" ? "Approved" : "Partly approved"} by ${r.decision.decidedByName} on ${formatDateTime(r.decision.decidedAt)}.${r.decision.comment ? `\n${r.decision.comment}` : ""}`}
        />
      ) : null}
      {r.cancellation ? (
        <Notice tone="warning" message={`Cancelled on ${formatDateTime(r.cancellation.cancelledAt)}${r.cancellation.reason ? `: ${r.cancellation.reason}` : "."}`} />
      ) : null}

      <Text style={s.section}>Items</Text>
      {r.items.map((i) => (
        <Card key={i.id} variant="outlined">
          <Text style={s.name}>{i.name}</Text>
          <Row label="Requested" value={`${i.requested} ${i.unit}`} />
          {i.approved !== null ? <Row label="Approved" value={`${i.approved} ${i.unit}`} /> : null}
          {i.notApproved !== null && Number(i.notApproved) > 0 ? <Row label="Not approved" value={`${i.notApproved} ${i.unit}`} /> : null}
          {i.approved !== null ? <Row label="Issued" value={`${i.issued} ${i.unit}`} /> : null}
          {i.outstanding !== null && r.status !== "cancelled" && r.status !== "rejected" ? <Row label="Still to be issued" value={`${i.outstanding} ${i.unit}`} strong /> : null}
        </Card>
      ))}

      {r.fulfillments.length > 0 ? <Text style={s.section}>Supplies issued</Text> : null}
      {r.fulfillments.map((f) => (
        <Card key={f.id} variant="outlined">
          <Text style={s.name}>
            Issue {f.number} · {formatDate(f.fulfilledOn)}
          </Text>
          {f.lines.map((l) => (
            <Row key={l.id} label={l.name} value={`${l.quantity} ${l.unit}`} />
          ))}
          <Text style={s.caption}>
            Issued by {f.issuedByName} · received by {f.receivedByName}
          </Text>
          {f.notes ? <Text style={s.caption}>{f.notes}</Text> : null}
          {f.confirmedAt ? (
            <Notice tone="success" message={`Receipt confirmed on ${formatDateTime(f.confirmedAt)}${f.confirmationNote ? `: ${f.confirmationNote}` : "."}`} />
          ) : operator ? (
            <Button label="I received these supplies" onPress={() => confirm(f)} loading={busy === `confirm-${f.id}`} />
          ) : (
            <Text style={s.caption}>Not yet confirmed by the operator.</Text>
          )}
        </Card>
      ))}

      {error ? <Notice tone="error" message={error} /> : null}

      {founder && r.status === "pending" ? <Button label="Review this request" onPress={() => router.push(`/stock-requests/review/${r.id}`)} /> : null}
      {canIssue ? <Button label="Issue supplies" onPress={() => router.push(`/stock-requests/fulfill/${r.id}`)} /> : null}
      {canCancel ? (
        cancelling ? (
          <Card>
            <Text style={s.name}>Cancel this request</Text>
            <Input label="Reason" value={reason} onChangeText={setReason} />
            <Button label="Cancel request" onPress={cancel} loading={busy === "cancel"} />
            <Button label="Keep request" variant="ghost" onPress={() => setCancelling(false)} disabled={busy !== null} />
          </Card>
        ) : (
          <Button label="Cancel request" variant="outline" onPress={() => setCancelling(true)} />
        )
      ) : null}

      <Text style={s.section}>History</Text>
      <Card>
        {r.events.length === 0 ? <Text style={s.muted}>No history yet.</Text> : null}
        {r.events.map((e) => (
          <View key={e.id} style={s.rowBetween}>
            <Text style={[s.muted, s.flex]}>{e.label}</Text>
            <Text style={s.caption}>
              {formatDateTime(e.createdAt)} · {e.actorName}
            </Text>
          </View>
        ))}
      </Card>
    </ScreenContainer>
  );
}
