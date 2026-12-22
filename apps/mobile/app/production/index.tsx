import { useState } from "react";
import { Alert, Pressable, RefreshControl, StyleSheet, Text, View } from "react-native";
import { useRouter } from "expo-router";
import {
  BrandHeader,
  Button,
  Card,
  EmptyState,
  ErrorState,
  LoadingState,
  Notice,
  ScreenContainer,
} from "@/components/ui";
import { useLoadDraft, useProductionSummary } from "@/features/production/api";
import { draftStore, useDraftState } from "@/features/production/draft-store";
import { buildHistory, fmtMilli, toMilli, type StockGroupItem } from "@/features/production/model";
import { Stat, StatusBadge, prodStyles as p } from "@/features/production/ProductionUi";
import { useSafeBack } from "@/hooks/use-safe-back";
import { formatDate } from "@/lib/format";
import { useConnectivity } from "@/offline/connectivity";
import { useOutbox } from "@/offline/outbox";
import { colors, spacing, typography } from "@/theme";

function Group({ title, items, empty }: { title: string; items: StockGroupItem[]; empty: string }) {
  return (
    <Card>
      <Text style={p.name}>{title}</Text>
      {items.length === 0 ? (
        <Text style={p.caption}>{empty}</Text>
      ) : (
        items.map((i) => (
          <View key={i.id} style={p.rowBetween}>
            <Text style={[p.muted, p.flex]}>{i.name}</Text>
            <Text style={toMilli(i.stock) === BigInt(0) ? styles.out : p.name}>
              {fmtMilli(toMilli(i.stock) ?? BigInt(0))} {i.unit}
            </Text>
          </View>
        ))
      )}
    </Card>
  );
}

/** Page 1 of 8: what was made today, what is left, and the Start Production button. */
export default function ProductionDashboard() {
  const goBack = useSafeBack("/(tabs)/more");
  const router = useRouter();
  useLoadDraft();
  const { draft } = useDraftState();
  const { online } = useConnectivity();
  const { entries } = useOutbox();
  const [reloadToken, setReloadToken] = useState(0);
  const summary = useProductionSummary(reloadToken + entries.length);
  const reload = () => setReloadToken((n) => n + 1);

  const discard = () =>
    Alert.alert("Discard this draft?", "The batch you were preparing on this phone will be removed. Nothing has changed in stock.", [
      { text: "Keep", style: "cancel" },
      { text: "Discard", style: "destructive", onPress: () => draftStore.clear() },
    ]);

  const saved =
    summary.state.status === "ready" && summary.state.savedAt
      ? new Date(summary.state.savedAt).toLocaleTimeString()
      : null;

  return (
    <ScreenContainer
      contentStyle={p.content}
      refreshControl={<RefreshControl refreshing={summary.isRefreshing} onRefresh={reload} />}
    >
      <BrandHeader onBack={goBack} />
      <Text style={p.title} accessibilityRole="header">
        Production
      </Text>

      {draft ? (
        <Card variant="muted">
          <Text style={p.name}>Draft on this phone</Text>
          <Text style={p.muted}>
            {draft.productName} · {formatDate(draft.productionDate)}. Saved on this phone only, stock has not changed.
          </Text>
          <View style={styles.actions}>
            <View style={p.flex}>
              <Button label="Continue" onPress={() => router.push("/production/new")} />
            </View>
            <View style={p.flex}>
              <Button label="Discard" variant="outline" onPress={discard} />
            </View>
          </View>
        </Card>
      ) : (
        <Button label="Start Production" onPress={() => router.push("/production/new")} />
      )}
      <Button label="Production history" variant="outline" onPress={() => router.push("/production/history")} />

      {!online ? <Notice tone="info" message="You're offline. Showing the figures last saved on this phone." /> : null}

      {summary.state.status === "loading" ? (
        <LoadingState message="Loading production..." />
      ) : summary.state.status !== "ready" ? (
        <ErrorState
          message={summary.state.status === "error" ? summary.state.message : "Production isn't available for your role."}
          onRetry={reload}
        />
      ) : (
        <>
          <Text style={p.section}>Today</Text>
          <View style={styles.stats}>
            <Stat label="Batches completed" value={String(summary.state.data.today.batches)} />
            <Stat
              label="Containers made"
              value={fmtMilli(toMilli(summary.state.data.today.containers) ?? BigInt(0))}
            />
            <Stat label="Peanut butter made" value={fmtMilli(toMilli(summary.state.data.today.weightKg) ?? BigInt(0))} unit="kg" />
          </View>

          <Text style={p.section}>Stock left</Text>
          <Group title="Raw peanuts" items={summary.state.data.stock.rawPeanuts} empty="No peanut items yet." />
          <Group title="Ingredients" items={summary.state.data.stock.ingredients} empty="No ingredient items yet." />
          <Group title="Packaging materials" items={summary.state.data.stock.packaging} empty="No packaging items yet." />
          <Group title="Finished products available" items={summary.state.data.stock.finishedProducts} empty="No finished products yet." />

          <Text style={p.section}>Low stock</Text>
          {summary.state.data.lowStock.length === 0 ? (
            <Text style={p.muted}>Nothing has run out.</Text>
          ) : (
            summary.state.data.lowStock.map((i) => (
              <Card key={i.id} variant="outlined">
                <Text style={styles.out}>
                  {i.name} has run out{i.isFinishedProduct ? " (finished product)" : ""}
                </Text>
              </Card>
            ))
          )}

          <View style={p.rowBetween}>
            <Text style={p.section}>Recent batches</Text>
            <Text style={styles.link} onPress={() => router.push("/production/history")} accessibilityRole="link">
              See all
            </Text>
          </View>
          {buildHistory(summary.state.data.recent, entries).slice(0, 5).length === 0 ? (
            <EmptyState icon="flask-outline" title="No batches yet" description="Start production to record your first batch." />
          ) : (
            buildHistory(summary.state.data.recent, entries)
              .slice(0, 5)
              .map((item) => (
                <Pressable key={item.key} onPress={() => router.push(`/production/${item.key}`)} accessibilityRole="button">
                  <Card variant="outlined">
                    <View style={p.rowBetween}>
                      <View style={p.flex}>
                        <Text style={p.name}>
                          {item.kind === "server" ? item.batch.batchNumber : "New batch"} ·{" "}
                          {item.kind === "server" ? item.batch.productName : item.queued.body.productName}
                        </Text>
                        <Text style={p.caption}>{formatDate(item.date)}</Text>
                      </View>
                      <StatusBadge item={item} />
                    </View>
                  </Card>
                </Pressable>
              ))
          )}
          {saved ? <Text style={p.caption}>Last updated {saved}</Text> : null}
        </>
      )}
    </ScreenContainer>
  );
}

const styles = StyleSheet.create({
  stats: { flexDirection: "row", flexWrap: "wrap", gap: spacing.md },
  actions: { flexDirection: "row", gap: spacing.md, marginTop: spacing.sm },
  out: { ...typography.bodyMedium, color: colors.danger },
  link: { ...typography.label, color: colors.brandPrimary },
});
