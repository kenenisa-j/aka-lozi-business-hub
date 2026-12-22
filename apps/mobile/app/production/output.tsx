import { Text, View } from "react-native";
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
import { draftStore, useDraftState } from "@/features/production/draft-store";
import { toMilli } from "@/features/production/model";
import { StepHeader, prodStyles as p } from "@/features/production/ProductionUi";
import { useProducts } from "@/features/sales/api";
import { productTitle } from "@/features/sales/model";
import { useSafeBack } from "@/hooks/use-safe-back";

/** Page 4 of 8: the finished containers made, per product and size. */
export default function ProductionOutputScreen() {
  const goBack = useSafeBack("/production/materials");
  const router = useRouter();
  const { draft } = useDraftState();
  const products = useProducts(0);

  if (!draft) {
    return (
      <ScreenContainer>
        <BrandHeader onBack={goBack} />
        <EmptyState icon="flask-outline" title="No batch started" description="Start a batch first." actionLabel="Start production" onAction={() => router.replace("/production/new")} />
      </ScreenContainer>
    );
  }

  const set = (id: string, change: Partial<{ containers: string; weightKg: string }>) =>
    draftStore.update((d) => {
      const next = { ...d.outputs };
      const merged = { containers: "", weightKg: "", ...next[id], ...change };
      if (!merged.containers.trim() && !merged.weightKg.trim()) delete next[id];
      else next[id] = merged;
      return { ...d, outputs: next };
    });

  const list = products.state.status === "ready" ? products.state.data.filter((x) => x.isActive) : [];

  return (
    <ScreenContainer contentStyle={p.content} keyboardAware>
      <BrandHeader onBack={goBack} />
      <Text style={p.title} accessibilityRole="header">
        Finished products
      </Text>
      <StepHeader step={3} />
      <Notice
        tone="info"
        message="Count only what is packed into containers. Peanut butter that is not packed is not added to stock, so nothing is counted twice."
      />
      {products.state.status === "loading" ? (
        <LoadingState message="Loading products..." />
      ) : products.state.status !== "ready" ? (
        <ErrorState message={products.state.status === "error" ? products.state.message : "Not available for your role."} />
      ) : list.length === 0 ? (
        <EmptyState icon="storefront-outline" title="No products set up" description="Add the products and sizes in Products & prices first." />
      ) : (
        <View style={p.list}>
          {list.map((prod) => {
            const o = draft.outputs[prod.id] ?? { containers: "", weightKg: "" };
            const c = o.containers.trim() ? toMilli(o.containers) : null;
            const badC = o.containers.trim() !== "" && (c === null || c <= BigInt(0) || c % BigInt(1000) !== BigInt(0));
            const badW = o.weightKg.trim() !== "" && toMilli(o.weightKg) === null;
            return (
              <Card key={prod.id} variant={o.containers.trim() ? "elevated" : "outlined"}>
                <Text style={p.name}>{productTitle(prod)}</Text>
                <Input
                  label={`Containers made (${prod.unitLabel})`}
                  value={o.containers}
                  onChangeText={(t) => set(prod.id, { containers: t.replace(/[^\d]/g, "") })}
                  keyboardType="number-pad"
                  errorText={badC ? "Enter a whole number above zero." : undefined}
                />
                <Input
                  label="Total weight (kg)"
                  value={o.weightKg}
                  onChangeText={(t) => set(prod.id, { weightKg: t.replace(",", ".") })}
                  keyboardType="decimal-pad"
                  errorText={badW ? "Enter the weight in kg, up to 3 decimals." : undefined}
                />
              </Card>
            );
          })}
        </View>
      )}
      <Input
        label="Production notes (optional)"
        value={draft.notes}
        onChangeText={(t) => draftStore.update((d) => ({ ...d, notes: t }))}
        multiline
      />
      <Button label="Next: losses" onPress={() => router.push("/production/losses")} />
    </ScreenContainer>
  );
}
