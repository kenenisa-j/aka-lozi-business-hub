import { useState } from "react";
import { Pressable, RefreshControl, StyleSheet, Text, View } from "react-native";
import { useRouter } from "expo-router";
import {
  BrandHeader,
  Card,
  DateField,
  EmptyState,
  ErrorState,
  Input,
  LoadingState,
  ScreenContainer,
} from "@/components/ui";
import { useBatches } from "@/features/production/api";
import { buildHistory, fmtMilli, matchesFilters, toMilli, type BatchStatus } from "@/features/production/model";
import { StatusBadge, prodStyles as p } from "@/features/production/ProductionUi";
import { useProducts } from "@/features/sales/api";
import { productTitle } from "@/features/sales/model";
import { useSafeBack } from "@/hooks/use-safe-back";
import { formatDate } from "@/lib/format";
import { useOutbox } from "@/offline/outbox";
import { colors, radius, spacing, typography } from "@/theme";

type StatusFilter = "all" | BatchStatus | "waiting";
const STATUSES: ReadonlyArray<{ value: StatusFilter; label: string }> = [
  { value: "all", label: "All" },
  { value: "completed", label: "Completed" },
  { value: "draft", label: "Draft" },
  { value: "waiting", label: "Waiting to sync" },
  { value: "reversed", label: "Corrected" },
];

/** Page 7 of 8: past batches, with search and filters for date, product and status. */
export default function ProductionHistoryScreen() {
  const goBack = useSafeBack("/production");
  const router = useRouter();
  const { entries } = useOutbox();
  const [reloadToken, setReloadToken] = useState(0);
  const [q, setQ] = useState("");
  const [status, setStatus] = useState<StatusFilter>("all");
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  const [product, setProduct] = useState<string | null>(null);
  const batches = useBatches({}, reloadToken + entries.length);
  const products = useProducts(0);
  const reload = () => setReloadToken((n) => n + 1);

  const server = batches.state.status === "ready" ? batches.state.data : [];
  const productName =
    product && products.state.status === "ready"
      ? products.state.data.find((x) => x.id === product)
      : undefined;
  const items = buildHistory(server, entries)
    .filter((i) => matchesFilters(i, { q, status, from, to }))
    .filter((i) =>
      !productName
        ? true
        : i.kind === "server"
          ? i.batch.products.includes(productTitle(productName))
          : i.queued.body.outputs.some((o) => o.productId === productName.id),
    );

  return (
    <ScreenContainer
      contentStyle={p.content}
      refreshControl={<RefreshControl refreshing={batches.isRefreshing} onRefresh={reload} />}
    >
      <BrandHeader onBack={goBack} />
      <Text style={p.title} accessibilityRole="header">
        Production history
      </Text>
      <Input label="Search batch number, product or person" value={q} onChangeText={setQ} />
      <View style={styles.chips}>
        {STATUSES.map((s) => (
          <Pressable
            key={s.value}
            onPress={() => setStatus(s.value)}
            accessibilityRole="button"
            accessibilityState={{ selected: status === s.value }}
            style={[styles.chip, status === s.value && styles.chipOn]}
          >
            <Text style={[styles.chipText, status === s.value && styles.chipTextOn]}>{s.label}</Text>
          </Pressable>
        ))}
      </View>
      {products.state.status === "ready" && products.state.data.length > 0 ? (
        <View style={styles.chips}>
          <Pressable onPress={() => setProduct(null)} style={[styles.chip, product === null && styles.chipOn]} accessibilityRole="button">
            <Text style={[styles.chipText, product === null && styles.chipTextOn]}>All products</Text>
          </Pressable>
          {products.state.data.map((x) => (
            <Pressable key={x.id} onPress={() => setProduct(x.id)} style={[styles.chip, product === x.id && styles.chipOn]} accessibilityRole="button">
              <Text style={[styles.chipText, product === x.id && styles.chipTextOn]}>{productTitle(x)}</Text>
            </Pressable>
          ))}
        </View>
      ) : null}
      <DateField label="From date" value={from} onChange={setFrom} optional />
      <DateField label="To date" value={to} onChange={setTo} optional />

      {batches.state.status === "loading" && items.length === 0 ? (
        <LoadingState message="Loading batches..." />
      ) : batches.state.status !== "ready" && items.length === 0 ? (
        <ErrorState message={batches.state.status === "error" ? batches.state.message : "Not available for your role."} onRetry={reload} />
      ) : items.length === 0 ? (
        <EmptyState icon="flask-outline" title="No batches found" description="Change the filters, or start production." actionLabel="Start production" onAction={() => router.push("/production/new")} />
      ) : (
        <View style={p.list}>
          {items.map((item) => (
            <Pressable key={item.key} onPress={() => router.push(`/production/${item.key}`)} accessibilityRole="button">
              <Card variant="outlined">
                <View style={p.rowBetween}>
                  <View style={p.flex}>
                    <Text style={p.name}>
                      {item.kind === "server" ? item.batch.batchNumber : "New batch"} · {formatDate(item.date)}
                    </Text>
                    <Text style={p.muted}>
                      {item.kind === "server"
                        ? item.batch.products.join(", ") || item.batch.productName
                        : item.queued.body.productName}
                    </Text>
                    <Text style={p.caption}>
                      {item.kind === "server"
                        ? `${fmtMilli(toMilli(item.batch.totalContainers) ?? BigInt(0))} containers · ${fmtMilli(toMilli(item.batch.totalOutputKg) ?? BigInt(0))} kg · ${item.batch.responsibleName}`
                        : `${item.queued.body.outputs.length} product line(s) · ${item.queued.body.responsibleName}`}
                    </Text>
                  </View>
                  <StatusBadge item={item} />
                </View>
              </Card>
            </Pressable>
          ))}
        </View>
      )}
    </ScreenContainer>
  );
}

const styles = StyleSheet.create({
  chips: { flexDirection: "row", flexWrap: "wrap", gap: spacing.sm },
  chip: { paddingHorizontal: spacing.md, paddingVertical: spacing.sm, borderRadius: radius.pill, borderWidth: 1, borderColor: colors.border, backgroundColor: colors.surface },
  chipOn: { borderColor: colors.brandPrimary, backgroundColor: colors.brandPrimarySoft },
  chipText: { ...typography.label, color: colors.textSecondary },
  chipTextOn: { color: colors.brandPrimary },
});
