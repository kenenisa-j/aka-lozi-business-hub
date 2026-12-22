import { useState } from "react";
import { Text, View } from "react-native";
import { useLocalSearchParams } from "expo-router";
import { BrandHeader, Button, Card, ErrorState, Input, LoadingState, Notice, ScreenContainer } from "@/components/ui";
import { useAuth } from "@/features/auth/AuthProvider";
import { cashPaths, describeCashError, useHandover } from "@/features/cash/api";
import { fmtCents, signedCents, toCents } from "@/features/cash/model";
import { HandoverBadge, Row, s } from "@/features/cash/CashUi";
import { useSafeBack } from "@/hooks/use-safe-back";
import { formatDate, formatDateTime, formatMoney } from "@/lib/format";
import { useConnectivity } from "@/offline/connectivity";

/** Pages 4 and 6: the whole handover, and where the named founder confirms the cash they really received. */
export default function HandoverDetailsScreen() {
  const goBack = useSafeBack("/handover/history");
  const { handoverId } = useLocalSearchParams<{ handoverId: string }>();
  const id = typeof handoverId === "string" ? handoverId : "";
  const { state, activeMembership, authorizedRequest } = useAuth();
  const { online } = useConnectivity();
  const [reload, setReload] = useState(0);
  const handover = useHandover(id, reload);
  const [received, setReceived] = useState("");
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const me = state.status === "signedIn" ? state.account.user.id : null;
  const businessId = activeMembership?.businessId ?? null;

  if (handover.state.status === "loading") return (<ScreenContainer><BrandHeader onBack={goBack} /><LoadingState message="Loading handover..." /></ScreenContainer>);
  if (handover.state.status !== "ready") return (<ScreenContainer><BrandHeader onBack={goBack} /><ErrorState message={handover.state.status === "error" ? handover.state.message : "Not available."} /></ScreenContainer>);
  const h = handover.state.data;
  const operator = activeMembership?.role === "sales_operator";
  const named = !operator && me === h.receivingFounderId;
  const canConfirm = named && ["submitted", "disputed"].includes(h.status);
  const typed = toCents(received);
  const diff = typed === null ? null : typed - (toCents(h.declaredAmount) ?? BigInt(0));

  const act = async (key: string, path: string, body: Record<string, unknown>) => {
    setBusy(key);
    setError(null);
    try {
      // Never queued: a confirmation only counts once AKA LOZI has recorded it.
      await authorizedRequest(path, { method: "POST", body });
      setReceived("");
      setNote("");
      setReload((n) => n + 1);
    } catch (caught) {
      setError(describeCashError(caught));
    } finally {
      setBusy(null);
    }
  };

  return (
    <ScreenContainer contentStyle={s.content} keyboardAware>
      <BrandHeader onBack={goBack} />
      <Text style={s.title} accessibilityRole="header">{h.handoverRef}</Text>
      <HandoverBadge status={h.status} />
      <Card>
        <Row label="Operator" value={h.operatorName} />
        <Row label="Receiving founder" value={h.receivingFounderName} />
        <Row label="Declared by the operator" value={formatMoney(h.declaredAmount, "ETB")} strong />
        <Row label="Actually received" value={h.receivedAmount !== null ? formatMoney(h.receivedAmount, "ETB") : "Not confirmed yet"} />
        {h.difference !== null ? <Row label="Difference" value={`${h.difference} ETB`} /> : null}
        {h.receivedAmount !== null && h.unconfirmedAmount !== "0.00" ? <Row label="Not confirmed" value={formatMoney(h.unconfirmedAmount, "ETB")} /> : null}
        <Row label="Handover time" value={formatDateTime(h.handoverAt)} />
        {h.businessDate ? <Row label="For the date" value={formatDate(h.businessDate)} /> : null}
        {h.submittedAt ? <Row label="Sent" value={formatDateTime(h.submittedAt)} /> : null}
        {h.confirmedAt ? <Row label="Confirmed" value={formatDateTime(h.confirmedAt)} /> : null}
        {h.notes ? <Text style={s.caption}>Notes: {h.notes}</Text> : null}
        {h.confirmationNote ? <Text style={s.caption}>Note from the founder: {h.confirmationNote}</Text> : null}
      </Card>
      {h.status === "submitted" ? <Notice tone="warning" message="Waiting for the founder to confirm. This is not counted as received yet." /> : null}
      {h.status === "disputed" ? <Notice tone="error" message={`A problem was reported: ${h.disputeReason ?? ""}`} /> : null}
      {h.status === "cancelled" ? <Notice tone="info" message={`Cancelled: ${h.cancelReason ?? ""}`} /> : null}
      {h.status === "partially_confirmed" ? <Notice tone="warning" message="Only part of the declared cash was received. The rest is still owed until a founder resolves it." /> : null}
      {error ? <Notice tone="error" message={error} /> : null}

      {canConfirm ? (
        <Card>
          <Text style={s.name}>Confirm the cash you received</Text>
          <Input label="Amount you actually received (ETB)" value={received} onChangeText={setReceived} keyboardType="decimal-pad" />
          {diff !== null ? <Text style={s.caption}>Declared {formatMoney(h.declaredAmount, "ETB")}. Difference {fmtCents(diff)} ETB{diff < BigInt(0) ? ` (${fmtCents(-diff)} will stay unconfirmed)` : ""}.</Text> : null}
          <Input label="Note (needed if the amount differs, or to report a problem)" value={note} onChangeText={setNote} multiline />
          {businessId ? (
            <>
              <Button label="Confirm what I received" onPress={() => void act("confirm", cashPaths.confirmHandover(businessId, h.id), { action: "confirm", receivedAmount: received, note: note.trim() || null })} loading={busy === "confirm"} disabled={!online || busy !== null || typed === null} />
              {h.status === "submitted" ? <Button label="Report a problem" variant="outline" onPress={() => void act("dispute", cashPaths.confirmHandover(businessId, h.id), { action: "dispute", note: note.trim() })} loading={busy === "dispute"} disabled={!online || busy !== null || note.trim().length < 3} /> : null}
            </>
          ) : null}
          {!online ? <Text style={s.caption}>You are offline. Confirming needs a connection.</Text> : null}
        </Card>
      ) : null}
      {!operator && !named && ["submitted", "disputed"].includes(h.status) ? <Notice tone="info" message={`Only ${h.receivingFounderName} can confirm this, because they are the one who received the cash.`} /> : null}
      {operator && ["draft", "submitted"].includes(h.status) && businessId ? (
        <Card>
          <Text style={s.name}>Cancel this handover</Text>
          <Input label="Reason" value={note} onChangeText={setNote} />
          <Button label="Cancel handover" variant="outline" onPress={() => void act("cancel", cashPaths.cancelHandover(businessId, h.id), { reason: note.trim() })} loading={busy === "cancel"} disabled={!online || busy !== null || note.trim().length < 3} />
        </Card>
      ) : null}

      <Text style={s.section}>History</Text>
      <Card>
        {h.events.map((e) => (
          <View key={e.id} style={s.rowBetween}>
            <Text style={[s.muted, s.flex]}>{e.action.replace(/_/g, " ")}{e.comment ? `: ${e.comment}` : ""}</Text>
            <Text style={s.caption}>{formatDateTime(e.createdAt)} · {e.actorName}</Text>
          </View>
        ))}
      </Card>
    </ScreenContainer>
  );
}
