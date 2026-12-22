import { useEffect, useState } from "react";
import { Alert, Text, View } from "react-native";
import { useLocalSearchParams, useRouter } from "expo-router";
import { BrandHeader, Button, Card, DateField, ErrorState, Input, LoadingState, Notice, ScreenContainer } from "@/components/ui";
import { useAuth } from "@/features/auth/AuthProvider";
import { newClientId } from "@/features/communication/api";
import { describeCashError, submitClosing, useDayPreview, useLoadCashDrafts } from "@/features/cash/api";
import { closingDrafts } from "@/features/cash/drafts";
import { PAYMENT_LABELS, buildClosingBody, closingProblems, emptyClosingDraft, fmtCents, reconcile, signedCents, unsentSaleCount, OUTCOME_LABELS, type ClosingDraft, type DayPreview } from "@/features/cash/model";
import { OutcomeBadge, Row, s, todayIso } from "@/features/cash/CashUi";
import { useSafeBack } from "@/hooks/use-safe-back";
import { formatDate, formatMoney } from "@/lib/format";
import { useOutbox } from "@/offline/outbox";

/**
 * Pages 2 to 7: pick the date, check the sales, reconcile payments and cash, add notes, confirm.
 * It reconciles the sales already recorded. It never creates revenue or posts anything.
 */
export default function PrepareClosingScreen() {
  const goBack = useSafeBack("/closing");
  const { entries } = useOutbox();
  useLoadCashDrafts();
  const { draft, loaded } = closingDrafts.useDraft();
  const params = useLocalSearchParams<{ date?: string }>();
  const [date, setDate] = useState(typeof params.date === "string" && /^\d{4}-\d{2}-\d{2}$/.test(params.date) ? params.date : todayIso());
  const day = useDayPreview(date, entries.length);

  // One draft per date: switching date starts a fresh one; the old one stays until it is sent or replaced.
  useEffect(() => {
    if (!loaded) return;
    if (!draft || draft.businessDate !== date) closingDrafts.store.start(emptyClosingDraft(newClientId(), date));
  }, [loaded, draft, date]);

  if (!draft || draft.businessDate !== date) {
    return (<ScreenContainer><BrandHeader onBack={goBack} /><LoadingState message="Opening your closing..." /></ScreenContainer>);
  }
  const unsent = unsentSaleCount(entries);

  return (
    <ScreenContainer contentStyle={s.content} keyboardAware>
      <BrandHeader onBack={goBack} />
      <Text style={s.title} accessibilityRole="header">Close the day</Text>
      <DateField label="Business date" value={date} onChange={setDate} maximumDate={new Date()} />

      {day.state.status === "loading" ? (
        <LoadingState message="Loading the sales for this date..." />
      ) : day.state.status !== "ready" ? (
        <ErrorState message={day.state.status === "error" ? day.state.message : "Not available."} />
      ) : (
        <ClosingBody draft={draft} data={day.state.data} unsent={unsent} goBack={goBack} />
      )}
    </ScreenContainer>
  );
}

function ClosingBody({ draft: d, data, unsent: pending, goBack }: { draft: ClosingDraft; data: DayPreview; unsent: number; goBack: () => void }) {
  const router = useRouter();
  const { activeMembership, authorizedRequest } = useAuth();
  const businessId = activeMembership?.businessId ?? null;
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [showProblems, setShowProblems] = useState(false);
  const setD = (patch: Partial<ClosingDraft>) => closingDrafts.store.update((x) => ({ ...x, ...patch }));
  const locked = data.closing && !["draft", "needs_correction", "reopened"].includes(data.closing.status);
  const r = reconcile(data.figures.expectedCash, d.countedCash);
  const problems = closingProblems(d, data.figures.expectedCash);

  const send = () => {
    setShowProblems(true);
    if (problems.length > 0 || !businessId) return;
    Alert.alert("Submit this closing?", "After you submit, you cannot change it unless a founder reopens it.", [
      { text: "Not yet", style: "cancel" },
      {
        text: "Submit",
        onPress: async () => {
          setBusy(true);
          setError(null);
          try {
            const outcome = await submitClosing(authorizedRequest, businessId, buildClosingBody(d, true));
            closingDrafts.store.clear();
            router.replace(outcome.kind === "sent" ? ((outcome.payload.closing as { id?: string } | null)?.id ? `/closing/${(outcome.payload.closing as { id: string }).id}` : "/closing") : "/closing");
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
    <>
      {locked ? <Notice tone="info" message={`This closing is ${data.closing?.status.replace(/_/g, " ")}. Open it to see it.`} /> : null}
      {data.closing?.status === "needs_correction" || data.closing?.status === "reopened" ? (
        <Notice tone="warning" message={`A founder asked for a correction${data.closing.review?.comment ? `: ${data.closing.review.comment}` : "."}`} />
      ) : null}
      {pending > 0 ? <Notice tone="warning" message={`${pending} sale${pending === 1 ? " is" : "s are"} saved on this phone and not sent yet. Send them first (Sync status), or they will be left out of this closing.`} /> : null}

      <Text style={s.section}>Sales on {formatDate(data.date)}</Text>
      <Card>
        <Row label="Completed sales" value={String(data.figures.salesCount)} />
        <Row label="Total sales" value={formatMoney(data.figures.totalSales, "ETB")} strong />
        <Row label="Voided sales (not counted)" value={`${data.figures.voidedCount} · ${formatMoney(data.figures.voidedTotal, "ETB")}`} />
        <Row label="Returns" value="Not recorded yet" />
      </Card>
      {data.sales.length === 0 ? <Text style={s.muted}>No sales were recorded on this date.</Text> : null}
      {data.sales.map((sale) => (
        <Card key={sale.id} variant="outlined">
          <View style={s.rowBetween}>
            <View style={s.flex}>
              <Text style={s.name}>{sale.saleRef}{sale.status === "voided" ? " · voided" : ""}</Text>
              <Text style={s.caption}>{new Date(sale.soldAt).toLocaleTimeString()} · {PAYMENT_LABELS[sale.paymentMethod] ?? sale.paymentMethod}</Text>
            </View>
            <Text style={s.name}>{formatMoney(sale.amount, "ETB")}</Text>
          </View>
        </Card>
      ))}

      <Text style={s.section}>Payments</Text>
      <Card>
        <Row label="Cash recorded" value={formatMoney(data.figures.cashSales, "ETB")} />
        <Row label="Bank transfer recorded" value={formatMoney(data.figures.transferSales, "ETB")} />
        <Row label="Mobile money recorded" value={formatMoney(data.figures.mobileSales, "ETB")} />
        <Text style={s.caption}>Bank and mobile money amounts are what you recorded. They are not checked against the bank or the mobile money account.</Text>
      </Card>

      <Text style={s.section}>Cash in hand</Text>
      <Card>
        <Row label="Opening cash" value="Not tracked" />
        <Row label="Cash sales received" value={formatMoney(data.figures.cashSales, "ETB")} />
        <Row label="Expected cash" value={formatMoney(data.figures.expectedCash, "ETB")} strong />
        <Text style={s.caption}>Expected cash is the cash sales for this date only. It does not include any cash you had before.</Text>
      </Card>
      <Input label="Cash you counted (ETB)" value={d.countedCash} onChangeText={(v) => setD({ countedCash: v })} keyboardType="decimal-pad" editable={!locked} />
      {r ? (
        <Card variant="muted">
          <View style={s.rowBetween}>
            <Text style={s.name}>{r.outcome === "balanced" ? "The cash is correct" : `${OUTCOME_LABELS[r.outcome]}: ${fmtCents(signedCents(r.difference) < BigInt(0) ? -signedCents(r.difference) : signedCents(r.difference))} ETB`}</Text>
            <OutcomeBadge outcome={r.outcome} />
          </View>
        </Card>
      ) : null}

      <Text style={s.section}>Notes</Text>
      {r && r.outcome !== "balanced" ? <Input label={`Why is the cash ${r.outcome === "shortage" ? "short" : "over"}? (required)`} value={d.explanation} onChangeText={(v) => setD({ explanation: v })} multiline editable={!locked} /> : null}
      <Input label="Other notes (optional)" value={d.notes} onChangeText={(v) => setD({ notes: v })} multiline editable={!locked} />
      <Text style={s.caption}>Photos or files cannot be attached to a closing yet.</Text>

      {showProblems && problems.length > 0 ? <Notice tone="error" message={problems.join("\n")} /> : null}
      {error ? <Notice tone="error" message={error} /> : null}
      <Notice tone="info" message="Closing the day does not create sales or change stock or the books. A founder reviews any difference." />
      <Button label="Review and submit" onPress={send} loading={busy} disabled={Boolean(locked) || pending > 0} />
      <Button label="Save draft on this phone" variant="outline" onPress={goBack} disabled={busy} />
    </>
  );
}
