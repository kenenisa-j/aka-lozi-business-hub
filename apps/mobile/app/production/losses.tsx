import { useState } from "react";
import { Pressable, StyleSheet, Text, View } from "react-native";
import { useRouter } from "expo-router";
import { BrandHeader, Button, Card, EmptyState, Input, Notice, ScreenContainer } from "@/components/ui";
import { newClientId } from "@/features/communication/api";
import { useProductionMaterials } from "@/features/production/api";
import { draftStore, useDraftState } from "@/features/production/draft-store";
import { LOSS_TYPES, lossLabel, toMilli, type DraftLoss } from "@/features/production/model";
import { StepHeader, prodStyles as p } from "@/features/production/ProductionUi";
import { useSafeBack } from "@/hooks/use-safe-back";
import { colors, radius, spacing, typography } from "@/theme";

/** Page 5 of 8: losses, each with a reason. A normal difference is never recorded as a loss for you. */
export default function ProductionLossesScreen() {
  const goBack = useSafeBack("/production/output");
  const router = useRouter();
  const { draft } = useDraftState();
  const materials = useProductionMaterials(0);
  const [adding, setAdding] = useState(false);

  if (!draft) {
    return (
      <ScreenContainer>
        <BrandHeader onBack={goBack} />
        <EmptyState icon="flask-outline" title="No batch started" description="Start a batch first." actionLabel="Start production" onAction={() => router.replace("/production/new")} />
      </ScreenContainer>
    );
  }
  const items = materials.state.status === "ready" ? materials.state.data : [];

  return (
    <ScreenContainer contentStyle={p.content} keyboardAware>
      <BrandHeader onBack={goBack} />
      <Text style={p.title} accessibilityRole="header">
        Production losses
      </Text>
      <StepHeader step={4} />
      <Text style={p.subtitle}>
        Add anything that was lost, spilled or damaged, and say why. If nothing was lost, continue.
      </Text>

      {draft.losses.length === 0 && !adding ? (
        <Card variant="muted">
          <Text style={p.muted}>No losses recorded.</Text>
        </Card>
      ) : null}
      {draft.losses.map((l) => (
        <Card key={l.key} variant="outlined">
          <View style={p.rowBetween}>
            <View style={p.flex}>
              <Text style={p.name}>{lossLabel(l.lossType)}</Text>
              <Text style={p.muted}>
                {l.inventoryItemId ? items.find((i) => i.id === l.inventoryItemId)?.name ?? "Item" : l.label}: {l.quantity}{" "}
                {l.inventoryItemId ? items.find((i) => i.id === l.inventoryItemId)?.unit ?? "" : l.unit}
              </Text>
              <Text style={p.caption}>Reason: {l.reason}</Text>
            </View>
            <Text
              style={styles.remove}
              onPress={() => draftStore.update((d) => ({ ...d, losses: d.losses.filter((x) => x.key !== l.key) }))}
              accessibilityRole="button"
            >
              Remove
            </Text>
          </View>
        </Card>
      ))}

      {adding ? (
        <LossForm
          items={items.map((i) => ({ id: i.id, name: i.name, unit: i.unit }))}
          onCancel={() => setAdding(false)}
          onAdd={(loss) => {
            draftStore.update((d) => ({ ...d, losses: [...d.losses, loss] }));
            setAdding(false);
          }}
        />
      ) : (
        <Button label="+ Add a loss" variant="outline" onPress={() => setAdding(true)} />
      )}
      <Button label="Next: review" onPress={() => router.push("/production/confirm")} disabled={adding} />
    </ScreenContainer>
  );
}

function LossForm({
  items,
  onAdd,
  onCancel,
}: {
  items: Array<{ id: string; name: string; unit: string }>;
  onAdd: (loss: DraftLoss) => void;
  onCancel: () => void;
}) {
  const [type, setType] = useState("raw_material");
  const [itemId, setItemId] = useState<string | null>(null);
  const [label, setLabel] = useState("Bulk peanut butter");
  const [unit, setUnit] = useState("kg");
  const [quantity, setQuantity] = useState("");
  const [reason, setReason] = useState("");
  const [notes, setNotes] = useState("");
  const [error, setError] = useState<string | null>(null);
  const needsItem = LOSS_TYPES.find((t) => t.value === type)?.needsItem ?? false;
  const item = items.find((i) => i.id === itemId);

  const add = () => {
    const q = toMilli(quantity);
    if (needsItem && !itemId) return setError("Choose what was lost.");
    if (q === null || q <= BigInt(0)) return setError("Enter a quantity above zero, up to 3 decimals.");
    if (reason.trim().length < 3) return setError("Explain why it was lost.");
    onAdd({
      key: newClientId(),
      lossType: type,
      inventoryItemId: needsItem ? itemId : null,
      label: needsItem ? item?.name ?? "" : label,
      unit: needsItem ? item?.unit ?? "" : unit,
      quantity: quantity.trim(),
      reason: reason.trim(),
      notes: notes.trim(),
    });
  };

  return (
    <Card>
      <Text style={p.name}>What kind of loss?</Text>
      <View style={styles.chips}>
        {LOSS_TYPES.map((t) => (
          <Pressable
            key={t.value}
            onPress={() => {
              setType(t.value);
              setItemId(null);
            }}
            accessibilityRole="button"
            accessibilityState={{ selected: type === t.value }}
            style={[styles.chip, type === t.value && styles.chipOn]}
          >
            <Text style={[styles.chipText, type === t.value && styles.chipTextOn]}>{t.label}</Text>
          </Pressable>
        ))}
      </View>
      {needsItem ? (
        <>
          <Text style={p.name}>What was lost?</Text>
          <View style={styles.chips}>
            {items.map((i) => (
              <Pressable
                key={i.id}
                onPress={() => setItemId(i.id)}
                accessibilityRole="button"
                accessibilityState={{ selected: itemId === i.id }}
                style={[styles.chip, itemId === i.id && styles.chipOn]}
              >
                <Text style={[styles.chipText, itemId === i.id && styles.chipTextOn]}>{i.name}</Text>
              </Pressable>
            ))}
          </View>
        </>
      ) : (
        <>
          <Input label="What was lost" value={label} onChangeText={setLabel} />
          <Input label="Unit" value={unit} onChangeText={setUnit} />
        </>
      )}
      <Input
        label={`Quantity${needsItem && item ? ` (${item.unit})` : ""}`}
        value={quantity}
        onChangeText={(t) => setQuantity(t.replace(",", "."))}
        keyboardType="decimal-pad"
      />
      <Input label="Reason" value={reason} onChangeText={setReason} />
      <Input label="Notes (optional)" value={notes} onChangeText={setNotes} multiline />
      {error ? <Notice tone="error" message={error} /> : null}
      <Button label="Add loss" onPress={add} />
      <Button label="Cancel" variant="ghost" onPress={onCancel} />
    </Card>
  );
}

const styles = StyleSheet.create({
  chips: { flexDirection: "row", flexWrap: "wrap", gap: spacing.sm, marginVertical: spacing.sm },
  chip: { paddingHorizontal: spacing.md, paddingVertical: spacing.sm, borderRadius: radius.pill, borderWidth: 1, borderColor: colors.border, backgroundColor: colors.surface },
  chipOn: { borderColor: colors.brandPrimary, backgroundColor: colors.brandPrimarySoft },
  chipText: { ...typography.label, color: colors.textSecondary },
  chipTextOn: { color: colors.brandPrimary },
  remove: { ...typography.label, color: colors.danger },
});
