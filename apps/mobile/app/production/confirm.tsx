import { useState } from "react";
import { StyleSheet, Text, View } from "react-native";
import { Ionicons } from "@expo/vector-icons";
import { useRouter } from "expo-router";
import {
  BrandHeader,
  Button,
  Card,
  EmptyState,
  LoadingState,
  Notice,
  ScreenContainer,
} from "@/components/ui";
import { useAuth } from "@/features/auth/AuthProvider";
import { describeProductionError, submitBatch, useProductionMaterials } from "@/features/production/api";
import { draftStore, useDraftState } from "@/features/production/draft-store";
import {
  buildBatchBody,
  confirmationNumbers,
  draftProblems,
  lossLabel,
  parseBatchDetail,
  stockChanges,
} from "@/features/production/model";
import { Row, StepHeader, prodStyles as p } from "@/features/production/ProductionUi";
import { useProducts } from "@/features/sales/api";
import { useSafeBack } from "@/hooks/use-safe-back";
import { formatDate, formatMoney } from "@/lib/format";
import { useConnectivity } from "@/offline/connectivity";
import { colors, radius, spacing, typography } from "@/theme";

type Result =
  | { kind: "completed"; batchId: string | null; number: string }
  | { kind: "draft"; batchId: string | null; number: string }
  | { kind: "queued"; clientBatchId: string; complete: boolean };

/** Page 6 of 8: check everything, then complete. */
export default function ProductionConfirmationScreen() {
  const goBack = useSafeBack("/production/losses");
  const router = useRouter();
  const { activeMembership, authorizedRequest } = useAuth();
  const { draft } = useDraftState();
  const materials = useProductionMaterials(0);
  const products = useProducts(0);
  const { online } = useConnectivity();
  const [busy, setBusy] = useState<"complete" | "draft" | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<Result | null>(null);
  const businessId = activeMembership?.businessId ?? null;

  if (result) {
    const done = result.kind === "completed";
    const queued = result.kind === "queued";
    return (
      <ScreenContainer contentStyle={p.content}>
        <BrandHeader />
        <View style={styles.resultBox}>
          <View style={[styles.icon, done ? styles.iconOk : styles.iconWait]}>
            <Ionicons name={done ? "checkmark-circle" : queued ? "time" : "document-text"} size={44} color={done ? colors.success : colors.warning} />
          </View>
          <Text style={styles.resultTitle} accessibilityRole="header">
            {done ? "Batch completed" : queued ? "Saved on this phone" : "Draft saved"}
          </Text>
          <Text style={styles.resultText}>
            {done
              ? `${result.number} is complete. Materials were taken out and the finished products were added to stock.`
              : queued
                ? result.complete
                  ? "This batch is NOT completed yet. It will be sent automatically when you are online. If stock is short then, it will be marked for your attention and nothing is lost."
                  : "This draft will be saved on AKA LOZI when you are online. Stock has not changed."
                : `${result.number} is saved as a draft. Stock has not changed.`}
          </Text>
        </View>
        {result.kind !== "queued" && result.batchId ? (
          <Button label="View batch" variant="outline" onPress={() => router.replace(`/production/${result.batchId}`)} />
        ) : queued ? (
          <Button label="See this batch" variant="outline" onPress={() => router.replace(`/production/local-${result.clientBatchId}`)} />
        ) : null}
        <Button label="Back to production" onPress={() => router.replace("/production")} />
      </ScreenContainer>
    );
  }

  if (!draft) {
    return (
      <ScreenContainer>
        <BrandHeader onBack={goBack} />
        <EmptyState icon="flask-outline" title="Nothing to confirm" description="Start a batch first." actionLabel="Start production" onAction={() => router.replace("/production/new")} />
      </ScreenContainer>
    );
  }
  if (materials.state.status === "loading" || products.state.status === "loading") {
    return (
      <ScreenContainer>
        <BrandHeader onBack={goBack} />
        <LoadingState message="Checking the batch..." />
      </ScreenContainer>
    );
  }
  const mats = materials.state.status === "ready" ? materials.state.data : [];
  const prods = products.state.status === "ready" ? products.state.data : [];
  const problems = draftProblems(draft, mats, prods, online);
  const nums = confirmationNumbers(draft, mats);
  const changes = stockChanges(draft, mats, prods);

  const send = async (complete: boolean) => {
    if (!businessId || busy) return;
    setBusy(complete ? "complete" : "draft");
    setError(null);
    try {
      const body = buildBatchBody(draft, complete);
      const outcome = await submitBatch(authorizedRequest, businessId, body);
      if (outcome.kind === "queued") {
        draftStore.clear();
        setResult({ kind: "queued", clientBatchId: body.clientBatchId, complete });
        return;
      }
      let id: string | null = null;
      let number = "Your batch";
      try {
        const detail = parseBatchDetail(outcome.payload);
        id = detail.id;
        number = detail.batchNumber;
      } catch {
        // saved; only the number could not be read
      }
      draftStore.clear();
      setResult({ kind: complete ? "completed" : "draft", batchId: id, number });
    } catch (caught) {
      setError(describeProductionError(caught));
    } finally {
      setBusy(null);
    }
  };

  return (
    <ScreenContainer contentStyle={p.content}>
      <BrandHeader onBack={goBack} />
      <Text style={p.title} accessibilityRole="header">
        Review and confirm
      </Text>
      <StepHeader step={5} />

      <Card>
        <Text style={p.name}>
          {draft.productName} · {formatDate(draft.productionDate)}
        </Text>
        <Text style={p.muted}>Responsible: {draft.responsibleName}</Text>
      </Card>

      <Text style={p.section}>Materials consumed</Text>
      <Card>
        <Row label="Peanuts" value={`${nums.peanutsKg} kg`} strong />
        {nums.otherIngredients.map((m) => (
          <Row key={m.name} label={m.name} value={`${m.quantity} ${m.unit}`} />
        ))}
        {nums.packaging.map((m) => (
          <Row key={m.name} label={m.name} value={`${m.quantity} ${m.unit}`} />
        ))}
      </Card>

      <Text style={p.section}>Finished products</Text>
      <Card>
        <Row label="Containers" value={nums.containers} strong />
        <Row label="Total weight" value={`${nums.outputKg} kg`} />
        <Row label="Expected from materials" value={`${nums.expectedKg} kg`} />
        <Row label="Difference" value={`${nums.differenceKg} kg`} />
        <Text style={p.caption}>A difference is shown as it is. It is not recorded as a loss unless you add one.</Text>
      </Card>

      <Text style={p.section}>Losses</Text>
      <Card>
        {draft.losses.length === 0 ? (
          <Text style={p.muted}>None recorded.</Text>
        ) : (
          draft.losses.map((l) => (
            <Row key={l.key} label={`${lossLabel(l.lossType)}: ${l.reason}`} value={`${l.quantity} ${l.inventoryItemId ? mats.find((m) => m.id === l.inventoryItemId)?.unit ?? "" : l.unit}`} />
          ))
        )}
      </Card>

      <Text style={p.section}>Stock changes</Text>
      <Card>
        {changes.length === 0 ? <Text style={p.muted}>Stock levels will be shown once they are loaded.</Text> : null}
        {changes.map((c) => (
          <View key={c.itemId} style={p.rowBetween}>
            <Text style={[p.muted, p.flex]}>{c.name}</Text>
            <Text style={p.name}>
              {c.before} → {c.after} {c.unit}
            </Text>
          </View>
        ))}
      </Card>

      <Text style={p.section}>Estimated cost</Text>
      <Card>
        {nums.estimatedCost ? (
          <>
            <Text style={p.name}>{formatMoney(nums.estimatedCost, "ETB")}</Text>
            <Text style={p.caption}>From the recorded cost of each material. The final cost is worked out when the batch is completed.</Text>
          </>
        ) : (
          <Text style={p.muted}>Cost pending: at least one material has no recorded cost, so no cost is shown or invented.</Text>
        )}
      </Card>

      {problems.length > 0 ? <Notice tone="error" message={[...new Set(problems.map((x) => x.message))].join(" ")} /> : null}
      {error ? <Notice tone="error" message={error} /> : null}
      {!online ? (
        <Notice tone="warning" message="You're offline. Completing will save this batch on your phone. It is only completed once AKA LOZI accepts it." />
      ) : (
        <Notice tone="info" message="Completing takes the materials out of stock and adds the finished products. A completed batch can't be edited, only corrected by a founder." />
      )}

      <Button
        label={online ? "Complete production" : "Save batch on this phone"}
        onPress={() => void send(true)}
        loading={busy === "complete"}
        disabled={problems.length > 0 || busy !== null}
      />
      <Button label="Save as draft" variant="outline" onPress={() => void send(false)} loading={busy === "draft"} disabled={busy !== null} />
      <Button label="Change something" variant="ghost" onPress={goBack} disabled={busy !== null} />
    </ScreenContainer>
  );
}

const styles = StyleSheet.create({
  resultBox: { alignItems: "center", gap: spacing.sm, paddingVertical: spacing.xl },
  icon: { width: 84, height: 84, borderRadius: radius.pill, alignItems: "center", justifyContent: "center" },
  iconOk: { backgroundColor: colors.successSoft },
  iconWait: { backgroundColor: colors.warningSoft },
  resultTitle: { ...typography.h1, color: colors.textPrimary, textAlign: "center" },
  resultText: { ...typography.body, color: colors.textSecondary, textAlign: "center" },
});
