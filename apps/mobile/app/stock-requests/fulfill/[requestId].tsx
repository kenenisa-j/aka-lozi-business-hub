import { useState } from "react";
import { Text } from "react-native";
import { useLocalSearchParams, useRouter } from "expo-router";
import { BrandHeader, Button, Card, DateField, ErrorState, Input, LoadingState, Notice, ScreenContainer } from "@/components/ui";
import { useAuth } from "@/features/auth/AuthProvider";
import { newClientId } from "@/features/communication/api";
import { describeStockError, stockPaths, useRequest } from "@/features/stock-requests/api";
import { fulfillCheck, type RequestDetail } from "@/features/stock-requests/model";
import { Row, StageBadge, s } from "@/features/stock-requests/StockUi";
import { useSafeBack } from "@/hooks/use-safe-back";
import { useConnectivity } from "@/offline/connectivity";

function todayIso(): string {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

/** Page 7 of 8: record the stock actually handed over. This is the only step that changes stock. */
export default function FulfillRequestScreen() {
  const goBack = useSafeBack("/stock-requests/manage");
  const { requestId } = useLocalSearchParams<{ requestId: string }>();
  const id = typeof requestId === "string" ? requestId : "";
  const request = useRequest(id, 0);
  if (request.state.status === "loading") {
    return (<ScreenContainer><BrandHeader onBack={goBack} /><LoadingState message="Loading request..." /></ScreenContainer>);
  }
  if (request.state.status !== "ready") {
    return (<ScreenContainer><BrandHeader onBack={goBack} /><ErrorState message={request.state.status === "error" ? request.state.message : "Not available for your role."} /></ScreenContainer>);
  }
  return <Form r={request.state.data} goBack={goBack} />;
}

function Form({ r, goBack }: { r: RequestDetail; goBack: () => void }) {
  const router = useRouter();
  const { activeMembership, authorizedRequest } = useAuth();
  const { online } = useConnectivity();
  // One id for this screen: sending twice (a slow answer, a double tap) can only ever record one issue.
  const [fulfillmentId] = useState(() => newClientId());
  const [issue, setIssue] = useState<Record<string, string>>({});
  const [date, setDate] = useState(todayIso());
  const [receiver, setReceiver] = useState(r.requesterName);
  const [notes, setNotes] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const businessId = activeMembership?.businessId ?? null;
  const open = ["approved", "partially_approved", "partially_fulfilled"].includes(r.status);
  const check = fulfillCheck(r.items, issue);
  const [shown, setShown] = useState(false);

  const send = async () => {
    setShown(true);
    if (!businessId || check.problems.length > 0) return;
    setBusy(true);
    setError(null);
    try {
      // Never queued: stock only changes once AKA LOZI confirms it has the stock.
      await authorizedRequest(stockPaths.fulfill(businessId, r.id), {
        method: "POST",
        body: { clientFulfillmentId: fulfillmentId, fulfilledOn: date, receivedByName: receiver.trim() || null, notes: notes.trim() || null, lines: check.lines },
      });
      router.replace(`/stock-requests/${r.id}`);
    } catch (caught) {
      setError(describeStockError(caught));
    } finally {
      setBusy(false);
    }
  };

  return (
    <ScreenContainer contentStyle={s.content} keyboardAware>
      <BrandHeader onBack={goBack} />
      <Text style={s.title} accessibilityRole="header">
        Issue supplies for {r.requestRef}
      </Text>
      <StageBadge stage={r.stage} />
      {!open ? <Notice tone="warning" message="Nothing can be issued for this request right now." /> : null}
      {!online ? <Notice tone="warning" message="You're offline. Issuing stock needs a connection, so it is never saved as done by mistake." /> : null}

      {r.items.map((item) => (
        <Card key={item.id} variant="outlined">
          <Text style={s.name}>{item.name}</Text>
          <Row label="Requested" value={`${item.requested} ${item.unit}`} />
          <Row label="Approved" value={`${item.approved ?? "0"} ${item.unit}`} />
          <Row label="Already issued" value={`${item.issued} ${item.unit}`} />
          <Row label="Still to be issued" value={`${item.outstanding ?? "0"} ${item.unit}`} strong />
          {Number(item.outstanding ?? 0) > 0 ? (
            <>
              <Input
                label={`Issued now (${item.unit})`}
                value={issue[item.id] ?? ""}
                onChangeText={(v) => setIssue((m) => ({ ...m, [item.id]: v }))}
                keyboardType="decimal-pad"
                editable={open}
              />
              <Text style={s.caption} onPress={() => setIssue((m) => ({ ...m, [item.id]: item.outstanding ?? "" }))} accessibilityRole="button">
                Issue everything that is left
              </Text>
            </>
          ) : (
            <Text style={s.caption}>Nothing left to issue.</Text>
          )}
        </Card>
      ))}

      <DateField label="Date issued" value={date} onChange={setDate} maximumDate={new Date()} />
      <Input label="Received by" value={receiver} onChangeText={setReceiver} />
      <Input label="Notes (optional)" value={notes} onChangeText={setNotes} multiline />

      {shown && check.problems.length > 0 ? <Notice tone="error" message={check.problems.join("\n")} /> : null}
      {error ? <Notice tone="error" message={error} /> : null}
      <Notice tone="info" message="Stock goes down by exactly what you enter here, not by what was requested or approved." />
      <Button label="Confirm issue" onPress={() => void send()} loading={busy} disabled={!open || !online} />
    </ScreenContainer>
  );
}
