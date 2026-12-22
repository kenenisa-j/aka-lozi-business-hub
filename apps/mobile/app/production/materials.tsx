import { useState } from "react";
import { StyleSheet, Text, View } from "react-native";
import { useRouter } from "expo-router";
import {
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
import { useProductionMaterials } from "@/features/production/api";
import { draftStore, useDraftState } from "@/features/production/draft-store";
import { fmtMilli, toMilli } from "@/features/production/model";
import { StepHeader, prodStyles as p } from "@/features/production/ProductionUi";
import { useSafeBack } from "@/hooks/use-safe-back";
import { useConnectivity } from "@/offline/connectivity";
import { categoryName } from "@/features/procurement/categories";
import { colors, spacing, typography } from "@/theme";

/** Page 3 of 8: the real quantities of each material used. Materials come from Inventory. */
export default function MaterialConsumptionScreen() {
  const goBack = useSafeBack("/production/new");
  const router = useRouter();
  const { draft } = useDraftState();
  const materials = useProductionMaterials(0);
  const { online } = useConnectivity();
  const [search, setSearch] = useState("");

  if (!draft) {
    return (
      <ScreenContainer>
        <BrandHeader onBack={goBack} />
        <EmptyState icon="flask-outline" title="No batch started" description="Start a batch first." actionLabel="Start production" onAction={() => router.replace("/production/new")} />
      </ScreenContainer>
    );
  }

  const set = (id: string, q: string) =>
    draftStore.update((d) => {
      const materialsNext = { ...d.materials };
      if (q.trim()) materialsNext[id] = q;
      else delete materialsNext[id];
      return { ...d, materials: materialsNext };
    });

  const list =
    materials.state.status === "ready"
      ? materials.state.data
          .filter((m) => !m.isFinishedProduct)
          .filter((m) => !search.trim() || m.name.toLowerCase().includes(search.trim().toLowerCase()))
      : [];
  const picked = Object.keys(draft.materials).length;

  return (
    <ScreenContainer contentStyle={p.content} keyboardAware>
      <BrandHeader onBack={goBack} />
      <Text style={p.title} accessibilityRole="header">
        Materials used
      </Text>
      <StepHeader step={2} />
      <Text style={p.subtitle}>Enter what was actually used. Leave blank what you did not use.</Text>
      {!online ? <Notice tone="info" message="Offline: stock levels are the ones last saved on this phone." /> : null}

      {materials.state.status === "loading" ? (
        <LoadingState message="Loading materials..." />
      ) : materials.state.status !== "ready" ? (
        <ErrorState message={materials.state.status === "error" ? materials.state.message : "Not available for your role."} />
      ) : materials.state.data.filter((m) => !m.isFinishedProduct).length === 0 ? (
        <EmptyState
          icon="cube-outline"
          title="No materials in Inventory"
          description="Add peanuts, ingredients and packaging in Inventory first. They are not fixed in the app."
        />
      ) : (
        <>
          <Input label="Search materials" value={search} onChangeText={setSearch} />
          <View style={p.list}>
            {list.map((m) => {
              const q = draft.materials[m.id] ?? "";
              const milli = q.trim() ? toMilli(q) : null;
              const stock = toMilli(m.stock.replace(/^-/, "0")) ?? BigInt(0);
              const invalid = q.trim() !== "" && (milli === null || milli <= BigInt(0));
              const over = online && milli !== null && milli > stock;
              const remaining = milli !== null && milli > BigInt(0) ? stock - milli : null;
              return (
                <Card key={m.id} variant={q.trim() ? "elevated" : "outlined"}>
                  <Text style={p.name}>{m.name}</Text>
                  <Text style={p.caption}>{categoryName(m.category)}</Text>
                  <Text style={p.muted}>
                    Available: {fmtMilli(stock)} {m.unit}
                  </Text>
                  <Input
                    label={`Used (${m.unit})`}
                    value={q}
                    onChangeText={(t) => set(m.id, t.replace(",", "."))}
                    keyboardType="decimal-pad"
                    errorText={invalid ? "Enter a number above zero, up to 3 decimals." : over ? `Only ${fmtMilli(stock)} ${m.unit} in stock.` : undefined}
                  />
                  {remaining !== null && !over ? (
                    <Text style={styles.after}>
                      Left after this batch: {fmtMilli(remaining)} {m.unit}
                    </Text>
                  ) : null}
                </Card>
              );
            })}
          </View>
        </>
      )}
      <Button label={`Next: finished products${picked ? ` (${picked} material${picked === 1 ? "" : "s"})` : ""}`} onPress={() => router.push("/production/output")} />
    </ScreenContainer>
  );
}

const styles = StyleSheet.create({
  after: { ...typography.caption, color: colors.brandPrimary, marginTop: spacing.xs },
});
