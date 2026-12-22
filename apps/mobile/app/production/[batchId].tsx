import { useState } from "react";
import { Alert, Text, View } from "react-native";
import { useLocalSearchParams, useRouter } from "expo-router";
import {
  Badge,
  BrandHeader,
  Button,
  Card,
  EmptyState,
  ErrorState,
  Input,
  LoadingState,
  Notice,
  ScreenContainer,
} from "@/components/ui";
import { useAuth } from "@/features/auth/AuthProvider";
import { describeProductionError, productionPaths, useBatch } from "@/features/production/api";
import { draftStore } from "@/features/production/draft-store";
import {
  SYNC_LABELS,
  draftFromDetail,
  findQueuedBatch,
  fmtMilli,
  lossLabel,
  syncStateOf,
  toMilli,
  type BatchDetail,
} from "@/features/production/model";
import { Row, prodStyles as p } from "@/features/production/ProductionUi";
import { useSafeBack } from "@/hooks/use-safe-back";
import { formatDate, formatDateTime, formatMoney } from "@/lib/format";
import { outbox, useOutbox } from "@/offline/outbox";

const num = (v: string) => fmtMilli(toMilli(v) ?? BigInt(0));
const MOVEMENT_LABELS: Record<string, string> = {
  production_consumption: "Used in production",
  production_output: "Made",
  production_loss: "Lost",
  production_reversal: "Correction",
};

/** Page 8 of 8: the whole record of one batch. */
export default function ProductionDetailsScreen() {
  const goBack = useSafeBack("/production/history");
  const { batchId } = useLocalSearchParams<{ batchId: string }>();
  const id = typeof batchId === "string" ? batchId : "";
  return id.startsWith("local-") ? (
    <WaitingBatch clientBatchId={id.slice(6)} goBack={goBack} />
  ) : (
    <ServerBatch batchId={id} goBack={goBack} />
  );
}

function WaitingBatch({ clientBatchId, goBack }: { clientBatchId: string; goBack: () => void }) {
  const router = useRouter();
  const { entries } = useOutbox();
  const q = findQueuedBatch(entries, clientBatchId);
  if (!q) {
    return (
      <ScreenContainer>
        <BrandHeader onBack={goBack} />
        <EmptyState icon="checkmark-circle-outline" title="Not waiting any more" description="This batch is no longer on this phone. Check Production history." actionLabel="Production history" onAction={() => router.replace("/production/history")} />
      </ScreenContainer>
    );
  }
  const state = syncStateOf(q.status);
  const remove = () =>
    Alert.alert("Remove this batch?", "It has not been recorded and no stock changed. If you remove it, the batch is lost.", [
      { text: "Keep it", style: "cancel" },
      { text: "Remove batch", style: "destructive", onPress: () => { outbox.discard(q.entryId); goBack(); } },
    ]);
  return (
    <ScreenContainer contentStyle={p.content}>
      <BrandHeader onBack={goBack} />
      <Text style={p.title} accessibilityRole="header">
        Batch on this phone
      </Text>
      <Badge label={SYNC_LABELS[state]} tone={state === "waiting" ? "warning" : "danger"} />
      {state === "waiting" ? (
        <Notice tone="warning" message={q.body.complete ? "Not completed yet. It is sent automatically when you are online." : "This draft will be saved when you are online."} />
      ) : (
        <Notice tone="error" message={q.message ?? "AKA LOZI could not accept this batch. Nothing was recorded and no stock changed."} />
      )}
      <Card>
        <Row label="Product" value={q.body.productName} />
        <Row label="Date" value={formatDate(q.body.productionDate)} />
        <Row label="Responsible" value={q.body.responsibleName} />
        <Row label="Materials" value={String(q.body.materials.length)} />
        <Row label="Product lines" value={String(q.body.outputs.length)} />
        <Row label="Losses" value={String(q.body.losses.length)} />
      </Card>
      {state !== "waiting" ? (
        <>
          <Button label="Try sending again" onPress={() => outbox.retry(q.entryId)} />
          <Button label="Remove this batch" variant="outline" onPress={remove} />
        </>
      ) : null}
      <Button label="Sync status" variant="ghost" onPress={() => router.push("/sync")} />
    </ScreenContainer>
  );
}

function ServerBatch({ batchId, goBack }: { batchId: string; goBack: () => void }) {
  const router = useRouter();
  const { activeMembership, authorizedRequest } = useAuth();
  const [reload, setReload] = useState(0);
  const batch = useBatch(batchId, reload);
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [fixing, setFixing] = useState(false);
  const businessId = activeMembership?.businessId ?? null;
  const isFounder = activeMembership?.role === "partner";

  if (batch.state.status === "loading") {
    return (<ScreenContainer><BrandHeader onBack={goBack} /><LoadingState message="Loading batch..." /></ScreenContainer>);
  }
  if (batch.state.status !== "ready") {
    return (<ScreenContainer><BrandHeader onBack={goBack} /><ErrorState message={batch.state.status === "error" ? batch.state.message : "Not available for your role."} /></ScreenContainer>);
  }
  const b: BatchDetail = batch.state.data;

  const correct = async () => {
    if (!businessId) return;
    if (reason.trim().length < 3) return setError("Explain why this batch is being corrected.");
    setBusy(true);
    setError(null);
    try {
      await authorizedRequest(productionPaths.reverse(businessId, b.id), { method: "POST", body: { reason: reason.trim() } });
      setFixing(false);
      setReload((n) => n + 1);
    } catch (caught) {
      setError(describeProductionError(caught));
    } finally {
      setBusy(false);
    }
  };

  const statusLabel = b.status === "completed" ? "Completed" : b.status === "reversed" ? "Corrected" : "Draft";
  return (
    <ScreenContainer contentStyle={p.content} keyboardAware>
      <BrandHeader onBack={goBack} />
      <Text style={p.title} accessibilityRole="header">
        {b.batchNumber}
      </Text>
      <Badge label={statusLabel} tone={b.status === "completed" ? "success" : "neutral"} />
      {b.status === "reversed" ? (
        <Notice tone="warning" message={`This batch was corrected${b.reversalReason ? `: ${b.reversalReason}` : "."} The stock it moved was put back.`} />
      ) : null}

      <Text style={p.section}>Batch</Text>
      <Card>
        <Row label="Product" value={b.productName} />
        <Row label="Production date" value={formatDate(b.productionDate)} />
        <Row label="Responsible" value={b.responsibleName} />
        {b.notes ? <Row label="Notes" value={b.notes} /> : null}
      </Card>

      <Text style={p.section}>Materials consumed</Text>
      <Card>
        {b.materials.length === 0 ? <Text style={p.muted}>None.</Text> : null}
        {b.materials.map((m) => (
          <Row key={m.id} label={m.itemName} value={`${num(m.quantity)} ${m.unit}`} />
        ))}
      </Card>

      <Text style={p.section}>Finished output</Text>
      <Card>
        {b.outputs.length === 0 ? <Text style={p.muted}>None.</Text> : null}
        {b.outputs.map((o) => (
          <Row key={o.id} label={`${o.productName} ${o.sizeLabel}`} value={`${num(o.containers)} containers · ${num(o.totalWeightKg)} kg`} />
        ))}
        <Row label="Total" value={`${num(b.totalContainers)} containers · ${num(b.totalOutputKg)} kg`} strong />
        <Row label="Expected from materials" value={`${b.yield.expectedKg} kg`} />
        <Row label="Difference" value={`${b.yield.differenceKg} kg`} />
      </Card>

      <Text style={p.section}>Losses</Text>
      <Card>
        {b.losses.length === 0 ? <Text style={p.muted}>None recorded.</Text> : null}
        {b.losses.map((l) => (
          <View key={l.id}>
            <Row label={`${lossLabel(l.lossType)}: ${l.label}`} value={`${num(l.quantity)} ${l.unit}`} />
            <Text style={p.caption}>Reason: {l.reason}{l.notes ? ` · ${l.notes}` : ""}</Text>
          </View>
        ))}
      </Card>

      <Text style={p.section}>Cost</Text>
      <Card>
        {b.status === "draft" ? (
          <Text style={p.muted}>Worked out when the batch is completed.</Text>
        ) : b.cost.status === "complete" && b.cost.materialCost ? (
          <Row label="Cost of materials used" value={formatMoney(b.cost.materialCost, "ETB")} strong />
        ) : (
          <Text style={p.muted}>Cost incomplete: a material had no recorded cost, so no cost was invented.</Text>
        )}
      </Card>

      <Text style={p.section}>Stock movements</Text>
      <Card>
        {b.movements.length === 0 ? <Text style={p.muted}>None. A draft does not change stock.</Text> : null}
        {b.movements.map((m) => (
          <View key={m.id} style={p.rowBetween}>
            <View style={p.flex}>
              <Text style={p.name}>{m.itemName}</Text>
              <Text style={p.caption}>{MOVEMENT_LABELS[m.sourceType] ?? m.sourceType}{m.balanceBefore && m.balanceAfter ? ` · ${num(m.balanceBefore)} → ${num(m.balanceAfter)}` : ""}</Text>
            </View>
            <Text style={p.name}>{toMilli(m.quantityDelta.replace("-", "")) !== null ? `${m.quantityDelta.startsWith("-") ? "-" : "+"}${num(m.quantityDelta.replace("-", ""))}` : m.quantityDelta} {m.unit}</Text>
          </View>
        ))}
      </Card>

      <Text style={p.section}>History</Text>
      <Card>
        <Row label="Created" value={formatDateTime(b.createdAt)} />
        {b.completedAt ? <Row label="Completed" value={formatDateTime(b.completedAt)} /> : null}
        {b.reversedAt ? <Row label="Corrected" value={formatDateTime(b.reversedAt)} /> : null}
        {b.audit.map((a, i) => (
          <Text key={`${a.action}-${i}`} style={p.caption}>
            {formatDateTime(a.createdAt)} · {a.action.replace("production.", "").replace(/_/g, " ")}
          </Text>
        ))}
      </Card>

      {b.status === "draft" ? (
        <Button
          label="Continue editing"
          onPress={() => {
            draftStore.start(draftFromDetail(b));
            router.push("/production/new");
          }}
        />
      ) : null}
      {b.status === "completed" && isFounder ? (
        fixing ? (
          <Card>
            <Text style={p.name}>Correct this batch</Text>
            <Text style={p.muted}>
              This puts the materials back and takes the finished products out of stock. The original record stays. It only works while the finished products are still in stock.
            </Text>
            <Input label="Reason" value={reason} onChangeText={setReason} />
            {error ? <Notice tone="error" message={error} /> : null}
            <Button label="Correct batch" onPress={() => void correct()} loading={busy} />
            <Button label="Cancel" variant="ghost" onPress={() => setFixing(false)} disabled={busy} />
          </Card>
        ) : (
          <Button label="Correct this batch" variant="outline" onPress={() => setFixing(true)} />
        )
      ) : null}
    </ScreenContainer>
  );
}
