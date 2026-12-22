import { useState } from "react";
import { Alert, Text, View } from "react-native";
import { useLocalSearchParams, useRouter } from "expo-router";
import { BrandHeader, Button, Card, ErrorState, Input, LoadingState, Notice, ScreenContainer } from "@/components/ui";
import { useAuth } from "@/features/auth/AuthProvider";
import { cashPaths, describeCashError, useClosing } from "@/features/cash/api";
import { PAYMENT_LABELS, signedCents } from "@/features/cash/model";
import { ClosingBadge, OutcomeBadge, Row, s } from "@/features/cash/CashUi";
import { useSafeBack } from "@/hooks/use-safe-back";
import { formatDate, formatDateTime, formatMoney } from "@/lib/format";
import { useConnectivity } from "@/offline/connectivity";

/** Page 8 (founder review) and page 9 (details): the submitted figures, what changed since, and the review. */
export default function ClosingDetailsScreen() {
  const goBack = useSafeBack("/closing");
  const router = useRouter();
  const { closingId } = useLocalSearchParams<{ closingId: string }>();
  const id = typeof closingId === "string" ? closingId : "";
  const { activeMembership, authorizedRequest } = useAuth();
  const { online } = useConnectivity();
  const [reload, setReload] = useState(0);
  const closing = useClosing(id, reload);
  const [comment, setComment] = useState("");
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const founder = activeMembership?.role === "partner";
  const businessId = activeMembership?.businessId ?? null;

  if (closing.state.status === "loading") return (<ScreenContainer><BrandHeader onBack={goBack} /><LoadingState message="Loading closing..." /></ScreenContainer>);
  if (closing.state.status !== "ready") return (<ScreenContainer><BrandHeader onBack={goBack} /><ErrorState message={closing.state.status === "error" ? closing.state.message : "Not available for your role."} /></ScreenContainer>);
  const c = closing.state.data;
  const diff = signedCents(c.cashDifference);

  const act = async (key: string, path: string, body: Record<string, unknown>) => {
    setBusy(key);
    setError(null);
    try {
      // Decisions are never queued: they only count once AKA LOZI has recorded them.
      await authorizedRequest(path, { method: "POST", body });
      setComment("");
      setReload((n) => n + 1);
    } catch (caught) {
      setError(describeCashError(caught));
    } finally {
      setBusy(null);
    }
  };
  const review = (action: "start_review" | "accept" | "needs_correction" | "reopen") => {
    if (!businessId) return;
    void act(action, cashPaths.review(businessId, c.id), { action, comment: comment.trim() || null });
  };
  const adjust = () => {
    if (!businessId) return;
    Alert.alert(
      "Authorize this adjustment?",
      `This writes the ${diff < BigInt(0) ? "shortage" : "overage"} of ${formatMoney(c.cashDifference?.replace("-", "") ?? "0", "ETB")} into the books. It cannot be undone.`,
      [{ text: "Cancel", style: "cancel" }, { text: "Authorize", style: "destructive", onPress: () => void act("adjust", cashPaths.adjustment(businessId, c.id), { comment: comment.trim() }) }],
    );
  };
  const canReview = founder && ["submitted", "under_review"].includes(c.status);

  return (
    <ScreenContainer contentStyle={s.content} keyboardAware>
      <BrandHeader onBack={goBack} />
      <Text style={s.title} accessibilityRole="header">{c.closingRef}</Text>
      <View style={s.rowBetween}>
        <ClosingBadge status={c.status} />
        <OutcomeBadge outcome={c.outcome} />
      </View>
      <Card>
        <Row label="Operator" value={c.operatorName} />
        <Row label="Business date" value={formatDate(c.businessDate)} />
        {c.submittedAt ? <Row label="Submitted" value={`${formatDateTime(c.submittedAt)} (version ${c.version})`} /> : null}
      </Card>

      {c.changes?.changed ? (
        <Notice
          tone="warning"
          message={`Since this was submitted: ${c.changes.lateSales.length} sale(s) were added and ${c.changes.voidedSince.length} sale(s) were voided. The submitted figures below are unchanged. Ask for a correction if they should be updated.`}
        />
      ) : null}

      {c.submitted ? (
        <>
          <Text style={s.section}>As submitted</Text>
          <Card>
            <Row label="Total sales" value={formatMoney(String(c.submitted.totalSales), "ETB")} strong />
            <Row label="Completed sales" value={String(c.submitted.salesCount)} />
            <Row label="Cash" value={formatMoney(String(c.submitted.cashSales), "ETB")} />
            <Row label="Bank transfer (recorded)" value={formatMoney(String(c.submitted.transferSales), "ETB")} />
            <Row label="Mobile money (recorded)" value={formatMoney(String(c.submitted.mobileSales), "ETB")} />
            <Row label="Voided (not counted)" value={`${String(c.submitted.voidedCount)} · ${formatMoney(String(c.submitted.voidedTotal), "ETB")}`} />
          </Card>
          <Text style={s.section}>Cash</Text>
          <Card>
            <Row label="Expected cash" value={formatMoney(String(c.submitted.expectedCash), "ETB")} />
            <Row label="Cash counted" value={formatMoney(c.countedCash ?? "0", "ETB")} />
            <Row label="Difference" value={`${c.cashDifference} ETB`} strong />
            {c.explanation ? <Text style={s.caption}>Explanation: {c.explanation}</Text> : null}
            {c.notes ? <Text style={s.caption}>Notes: {c.notes}</Text> : null}
            <Text style={s.caption}>Opening cash is not tracked. Bank and mobile money amounts are recorded, not verified.</Text>
          </Card>
        </>
      ) : (
        <Notice tone="info" message="This closing has not been submitted yet." />
      )}

      {c.review ? <Notice tone={c.status === "accepted" ? "success" : "warning"} message={`${c.review.byName} on ${formatDateTime(c.review.at)}${c.review.comment ? `: ${c.review.comment}` : ""}`} /> : null}
      {c.adjustment ? <Notice tone="info" message={`A founder authorized writing off ${c.adjustment.amount} ETB on ${formatDateTime(c.adjustment.at)}.`} /> : null}

      {c.sales.length > 0 ? <Text style={s.section}>Sales included</Text> : null}
      {c.sales.map((sale) => (
        <Card key={sale.id} variant="outlined">
          <View style={s.rowBetween}>
            <View style={s.flex}>
              <Text style={s.name}>{sale.saleRef}{sale.status === "voided" ? " · voided" : ""}</Text>
              <Text style={s.caption}>{PAYMENT_LABELS[sale.paymentMethod] ?? sale.paymentMethod}</Text>
            </View>
            <Text style={s.name}>{formatMoney(sale.amount, "ETB")}</Text>
          </View>
        </Card>
      ))}

      {error ? <Notice tone="error" message={error} /> : null}
      {!online && founder ? <Notice tone="warning" message="You're offline. Reviews need a connection." /> : null}

      {canReview ? (
        <Card>
          <Text style={s.name}>Review</Text>
          <Input label="Comment (needed to ask for a correction or to reopen)" value={comment} onChangeText={setComment} multiline />
          <Button label="Accept closing" onPress={() => review("accept")} loading={busy === "accept"} disabled={!online || busy !== null} />
          <Button label="Ask for a correction" variant="outline" onPress={() => review("needs_correction")} loading={busy === "needs_correction"} disabled={!online || busy !== null} />
          <Button label="Reopen" variant="outline" onPress={() => review("reopen")} loading={busy === "reopen"} disabled={!online || busy !== null} />
        </Card>
      ) : null}
      {founder && c.status === "accepted" ? (
        <Card>
          <Text style={s.name}>After acceptance</Text>
          <Input label="Reason (needed to reopen or adjust)" value={comment} onChangeText={setComment} multiline />
          {diff !== BigInt(0) && !c.adjustment ? <Button label="Authorize cash adjustment" onPress={adjust} loading={busy === "adjust"} disabled={!online || busy !== null || comment.trim().length < 3} /> : null}
          {!c.adjustment ? <Button label="Reopen closing" variant="outline" onPress={() => review("reopen")} disabled={!online || busy !== null} /> : null}
        </Card>
      ) : null}
      {!founder && ["needs_correction", "reopened"].includes(c.status) ? <Button label="Correct and send again" onPress={() => router.push(`/closing/prepare?date=${c.businessDate}`)} /> : null}

      <Text style={s.section}>History</Text>
      <Card>
        {c.events.map((e) => (
          <View key={e.id} style={s.rowBetween}>
            <Text style={[s.muted, s.flex]}>{e.action.replace(/_/g, " ")}{e.comment ? `: ${e.comment}` : ""}</Text>
            <Text style={s.caption}>{formatDateTime(e.createdAt)} · {e.actorName}</Text>
          </View>
        ))}
      </Card>
    </ScreenContainer>
  );
}
