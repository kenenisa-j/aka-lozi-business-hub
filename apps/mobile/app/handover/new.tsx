import { useEffect, useState } from "react";
import { Alert, Text } from "react-native";
import { useRouter } from "expo-router";
import { BrandHeader, Button, Card, Input, LoadingState, Notice, ScreenContainer } from "@/components/ui";
import { useAuth } from "@/features/auth/AuthProvider";
import { newClientId } from "@/features/communication/api";
import { describeCashError, submitHandover, useBalances, useFounders, useLoadCashDrafts } from "@/features/cash/api";
import { handoverDrafts } from "@/features/cash/drafts";
import { buildHandoverBody, emptyHandoverDraft, fmtCents, handoverProblems, signedCents, toCents } from "@/features/cash/model";
import { Chips, Row, s } from "@/features/cash/CashUi";
import { useSafeBack } from "@/hooks/use-safe-back";
import { formatMoney } from "@/lib/format";

/** Page 2: record cash given to a founder. Saving it does not reduce what you owe; only a founder's confirmation does. */
export default function NewHandoverScreen() {
  const goBack = useSafeBack("/handover");
  const router = useRouter();
  const { activeMembership, authorizedRequest } = useAuth();
  useLoadCashDrafts();
  const { draft, loaded } = handoverDrafts.useDraft();
  const founders = useFounders(0);
  const balances = useBalances(0);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [show, setShow] = useState(false);

  useEffect(() => {
    if (loaded && !draft) handoverDrafts.store.start(emptyHandoverDraft(newClientId(), new Date().toISOString()));
  }, [loaded, draft]);
  if (!draft) return (<ScreenContainer><BrandHeader onBack={goBack} /><LoadingState message="Opening your handover..." /></ScreenContainer>);

  const businessId = activeMembership?.businessId ?? null;
  const mine = balances.state.status === "ready" ? balances.state.data.balances[0] ?? null : null;
  const available = mine ? mine.availableToHandOver : null;
  const amount = toCents(draft.amount);
  const problems = handoverProblems(draft, available);
  const remaining = mine && amount !== null ? fmtCents(signedCents(mine.outstanding) - amount) : null;
  const set = (patch: Partial<typeof draft>) => handoverDrafts.store.update((d) => ({ ...d, ...patch }));

  const send = () => {
    setShow(true);
    if (problems.length > 0 || !businessId) return;
    Alert.alert("Send this handover?", `You are telling ${draft.receivingFounderName} you gave them ${draft.amount} ETB. They must confirm the cash they really received.`, [
      { text: "Not yet", style: "cancel" },
      {
        text: "Send",
        onPress: async () => {
          setBusy(true);
          setError(null);
          try {
            const body = buildHandoverBody({ ...draft, handoverAt: new Date().toISOString() }, true);
            const outcome = await submitHandover(authorizedRequest, businessId, body);
            handoverDrafts.store.clear();
            const id = outcome.kind === "sent" ? (outcome.payload.handover as { id?: string } | null)?.id : undefined;
            router.replace(id ? `/handover/${id}` : "/handover");
          } catch (caught) {
            setError(describeCashError(caught));
          } finally {
            setBusy(false);
          }
        },
      },
    ]);
  };

  return (
    <ScreenContainer contentStyle={s.content} keyboardAware>
      <BrandHeader onBack={goBack} />
      <Text style={s.title} accessibilityRole="header">New cash handover</Text>
      <Card variant="muted"><Text style={s.name}>Reference</Text><Text style={s.muted}>A unique number is given when it reaches AKA LOZI.</Text></Card>
      {mine ? (
        <Card>
          <Row label="Cash collected from sales" value={formatMoney(mine.cashCollected, "ETB")} />
          <Row label="Already confirmed by founders" value={formatMoney(mine.confirmedReceived, "ETB")} />
          <Row label="Waiting for confirmation" value={formatMoney(mine.pendingConfirmation, "ETB")} />
          <Row label="You still hold" value={formatMoney(mine.outstanding, "ETB")} strong />
          <Row label="You can hand over now" value={formatMoney(mine.availableToHandOver, "ETB")} />
          {remaining !== null ? <Row label="Left after this is confirmed" value={formatMoney(remaining, "ETB")} /> : null}
        </Card>
      ) : (
        <Notice tone="info" message="Your balance can't be shown right now. AKA LOZI checks the amount when it receives the handover." />
      )}

      <Text style={s.section}>Who received the cash?</Text>
      {founders.state.status === "ready" ? (
        <Chips
          options={founders.state.data.map((f) => ({ value: f.id as string | null, label: f.name }))}
          value={draft.receivingFounderId || null}
          onChange={(id) => set({ receivingFounderId: id ?? "", receivingFounderName: founders.state.status === "ready" ? founders.state.data.find((f) => f.id === id)?.name ?? "" : "" })}
        />
      ) : <Text style={s.muted}>The list of founders is not available right now.</Text>}
      <Input label="Amount handed over (ETB)" value={draft.amount} onChangeText={(v) => set({ amount: v })} keyboardType="decimal-pad" />
      <Input label="Notes (optional)" value={draft.notes} onChangeText={(v) => set({ notes: v })} multiline />
      <Text style={s.caption}>Photos cannot be attached to a handover yet.</Text>
      {show && problems.length > 0 ? <Notice tone="error" message={problems.join("\n")} /> : null}
      {error ? <Notice tone="error" message={error} /> : null}
      <Button label="Send to the founder" onPress={send} loading={busy} />
      <Button label="Save draft on this phone" variant="outline" onPress={goBack} disabled={busy} />
    </ScreenContainer>
  );
}
