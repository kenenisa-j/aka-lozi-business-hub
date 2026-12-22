import { useState } from "react";
import { Text, View } from "react-native";
import { useLocalSearchParams, useRouter } from "expo-router";
import { BrandHeader, Button, Card, ErrorState, Input, LoadingState, Notice, ScreenContainer } from "@/components/ui";
import { useAuth } from "@/features/auth/AuthProvider";
import { describeStockError, stockPaths, useRequest } from "@/features/stock-requests/api";
import { reviewOutcome } from "@/features/stock-requests/model";
import { Row, StageBadge, s } from "@/features/stock-requests/StockUi";
import { useSafeBack } from "@/hooks/use-safe-back";
import { formatDate } from "@/lib/format";
import { useConnectivity } from "@/offline/connectivity";

/** Page 6 of 8: a founder approves, partly approves or rejects. Stock does not change here. */
export default function ReviewRequestScreen() {
  const goBack = useSafeBack("/stock-requests/manage");
  const router = useRouter();
  const { requestId } = useLocalSearchParams<{ requestId: string }>();
  const id = typeof requestId === "string" ? requestId : "";
  const { activeMembership, authorizedRequest } = useAuth();
  const { online } = useConnectivity();
  const request = useRequest(id, 0);
  const [approved, setApproved] = useState<Record<string, string>>({});
  const [comment, setComment] = useState("");
  const [busy, setBusy] = useState<"approve" | "reject" | null>(null);
  const [error, setError] = useState<string | null>(null);
  const businessId = activeMembership?.businessId ?? null;

  if (request.state.status === "loading") {
    return (<ScreenContainer><BrandHeader onBack={goBack} /><LoadingState message="Loading request..." /></ScreenContainer>);
  }
  if (request.state.status !== "ready") {
    return (<ScreenContainer><BrandHeader onBack={goBack} /><ErrorState message={request.state.status === "error" ? request.state.message : "Not available for your role."} /></ScreenContainer>);
  }
  const r = request.state.data;
  const outcome = reviewOutcome(r.items, approved, comment);
  const open = r.status === "pending";

  const send = async (intent: "approve" | "reject") => {
    if (!businessId) return;
    setError(null);
    if (intent === "reject" && comment.trim().length < 3) return setError("A rejection needs a reason.");
    if (intent === "approve" && outcome.kind === "invalid") return setError(outcome.problems[0] ?? "Check the quantities.");
    setBusy(intent);
    try {
      // A decision is never queued: it only counts once AKA LOZI has recorded it.
      await authorizedRequest(stockPaths.decision(businessId, r.id), {
        method: "POST",
        body: intent === "reject" ? { intent, comment: comment.trim() } : { intent, comment: comment.trim() || null, lines: outcome.lines },
      });
      router.replace(`/stock-requests/${r.id}`);
    } catch (caught) {
      setError(describeStockError(caught));
    } finally {
      setBusy(null);
    }
  };

  return (
    <ScreenContainer contentStyle={s.content} keyboardAware>
      <BrandHeader onBack={goBack} />
      <Text style={s.title} accessibilityRole="header">
        Review {r.requestRef}
      </Text>
      <StageBadge stage={r.stage} />
      <Card>
        <Row label="Requested by" value={r.requesterName} />
        <Row label="Date" value={formatDate(r.requestDate)} />
        <Row label="How urgent" value={r.priority === "urgent" ? "Urgent" : "Normal"} />
        <Row label="Reason" value={r.reason} />
        {r.notes ? <Row label="Notes" value={r.notes} /> : null}
      </Card>

      {!open ? <Notice tone="warning" message="This request has already been decided." /> : null}
      {!online ? <Notice tone="warning" message="You're offline. A decision can only be made while connected, so it is never saved as done by mistake." /> : null}

      <Text style={s.section}>Approve quantities</Text>
      {r.items.map((item) => {
        const left = outcome.notApproved[item.id];
        return (
          <Card key={item.id} variant="outlined">
            <Text style={s.name}>{item.name}</Text>
            <Text style={s.caption}>Requested {item.requested} {item.unit}</Text>
            <Input
              label={`Approve (${item.unit})`}
              value={approved[item.id] ?? item.requested}
              onChangeText={(v) => setApproved((a) => ({ ...a, [item.id]: v }))}
              keyboardType="decimal-pad"
              editable={open}
            />
            {left !== undefined && Number(left) > 0 ? <Text style={s.problem}>Not approved: {left} {item.unit}</Text> : null}
          </Card>
        );
      })}

      <Input label="Comment (needed for a rejection or a partial approval)" value={comment} onChangeText={setComment} multiline />
      {outcome.problems.length > 0 ? <Text style={s.problem}>{outcome.problems.join("\n")}</Text> : null}
      {error ? <Notice tone="error" message={error} /> : null}
      <Notice tone="info" message="Deciding does not change stock. Stock only changes when you issue the supplies." />
      <View style={s.list}>
        <Button
          label={outcome.kind === "partially_approved" ? "Approve these quantities" : "Approve request"}
          onPress={() => void send("approve")}
          loading={busy === "approve"}
          disabled={!open || !online || busy !== null || outcome.kind === "invalid"}
        />
        <Button label="Reject request" variant="outline" onPress={() => void send("reject")} loading={busy === "reject"} disabled={!open || !online || busy !== null} />
      </View>
    </ScreenContainer>
  );
}
