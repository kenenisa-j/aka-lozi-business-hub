import { useEffect, useState } from "react";
import { Pressable, Text, View } from "react-native";
import { useRouter } from "expo-router";
import { BrandHeader, Button, Card, DateField, Input, LoadingState, Notice, ScreenContainer } from "@/components/ui";
import { useAuth } from "@/features/auth/AuthProvider";
import { newClientId } from "@/features/communication/api";
import { describeStockError, submitRequest, useLoadRequestDraft, useRequestableItems } from "@/features/stock-requests/api";
import { requestDraftStore, useRequestDraft } from "@/features/stock-requests/draft-store";
import {
  buildRequestBody,
  categoryLabel,
  draftProblems,
  emptyDraft,
  type RequestableItem,
} from "@/features/stock-requests/model";
import { s } from "@/features/stock-requests/StockUi";
import { useSafeBack } from "@/hooks/use-safe-back";

function todayIso(): string {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

/** Page 2 of 8: prepare a request. It stays on this phone until it is sent; no stock moves. */
export default function NewStockRequestScreen() {
  const goBack = useSafeBack("/stock-requests");
  const router = useRouter();
  const { activeMembership, authorizedRequest } = useAuth();
  useLoadRequestDraft();
  const { draft, loaded } = useRequestDraft();
  const items = useRequestableItems(0);
  const [category, setCategory] = useState<string | null>(null);
  const [search, setSearch] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [showProblems, setShowProblems] = useState(false);

  useEffect(() => {
    if (loaded && !draft) requestDraftStore.start(emptyDraft(newClientId(), todayIso()));
  }, [loaded, draft]);

  if (!draft) {
    return (
      <ScreenContainer>
        <BrandHeader onBack={goBack} />
        <LoadingState message="Opening your draft..." />
      </ScreenContainer>
    );
  }

  const businessId = activeMembership?.businessId ?? null;
  const catalog: RequestableItem[] = items.state.status === "ready" ? items.state.data : [];
  const categories = [...new Set(catalog.map((i) => categoryLabel(i.category)))].sort();
  const taken = new Set(draft.items.map((l) => l.inventoryItemId));
  const needle = search.trim().toLowerCase();
  const choices = catalog
    .filter((i) => !taken.has(i.id))
    .filter((i) => (category ? categoryLabel(i.category) === category : true))
    .filter((i) => (needle ? i.name.toLowerCase().includes(needle) || i.itemCode.toLowerCase().includes(needle) : true))
    .slice(0, 12);
  const problems = draftProblems(draft);

  const add = (item: RequestableItem) =>
    requestDraftStore.update((d) => ({
      ...d,
      items: [...d.items, { inventoryItemId: item.id, name: item.name, category: item.category, unit: item.unit, quantity: "" }],
    }));
  const setQty = (id: string, quantity: string) =>
    requestDraftStore.update((d) => ({ ...d, items: d.items.map((l) => (l.inventoryItemId === id ? { ...l, quantity } : l)) }));
  const remove = (id: string) => requestDraftStore.update((d) => ({ ...d, items: d.items.filter((l) => l.inventoryItemId !== id) }));

  const send = async () => {
    setShowProblems(true);
    if (problems.length > 0 || !businessId) return;
    setBusy(true);
    setError(null);
    try {
      const outcome = await submitRequest(authorizedRequest, businessId, buildRequestBody(draft, true));
      requestDraftStore.clear();
      if (outcome.kind === "sent") {
        const id = (outcome.payload.request as { id?: string } | null)?.id;
        router.replace(id ? `/stock-requests/${id}` : "/stock-requests/mine");
      } else {
        router.replace("/stock-requests/mine");
      }
    } catch (caught) {
      // AKA LOZI answered and refused: nothing was sent, and the draft is still here.
      setError(describeStockError(caught));
    } finally {
      setBusy(false);
    }
  };

  return (
    <ScreenContainer contentStyle={s.content} keyboardAware>
      <BrandHeader onBack={goBack} />
      <Text style={s.title} accessibilityRole="header">
        New stock request
      </Text>
      <Card variant="muted">
        <Text style={s.name}>Request number</Text>
        <Text style={s.muted}>A unique number is given when the request reaches AKA LOZI.</Text>
      </Card>

      <DateField
        label="Request date"
        value={draft.requestDate}
        onChange={(v) => requestDraftStore.update((d) => ({ ...d, requestDate: v }))}
        maximumDate={new Date()}
      />

      <Text style={s.section}>How urgent?</Text>
      <View style={s.chips}>
        {(["normal", "urgent"] as const).map((p) => (
          <Pressable
            key={p}
            onPress={() => requestDraftStore.update((d) => ({ ...d, priority: p }))}
            accessibilityRole="button"
            accessibilityState={{ selected: draft.priority === p }}
            style={[s.chip, draft.priority === p && s.chipOn]}
          >
            <Text style={[s.chipText, draft.priority === p && s.chipTextOn]}>{p === "urgent" ? "Urgent" : "Normal"}</Text>
          </Pressable>
        ))}
      </View>

      <Input
        label="Why do you need these supplies?"
        value={draft.reason}
        onChangeText={(v) => requestDraftStore.update((d) => ({ ...d, reason: v }))}
        multiline
      />
      <Input
        label="Notes (optional)"
        value={draft.notes}
        onChangeText={(v) => requestDraftStore.update((d) => ({ ...d, notes: v }))}
        multiline
      />

      <Text style={s.section}>Items requested</Text>
      {draft.items.length === 0 ? <Text style={s.muted}>Choose what you need below.</Text> : null}
      {draft.items.map((line) => (
        <Card key={line.inventoryItemId} variant="outlined">
          <View style={s.rowBetween}>
            <View style={s.flex}>
              <Text style={s.name}>{line.name}</Text>
              <Text style={s.caption}>
                {categoryLabel(line.category)} · counted in {line.unit}
              </Text>
            </View>
            <Text style={s.caption} onPress={() => remove(line.inventoryItemId)} accessibilityRole="button">
              Remove
            </Text>
          </View>
          <Input
            label={`Quantity (${line.unit})`}
            value={line.quantity}
            onChangeText={(v) => setQty(line.inventoryItemId, v)}
            keyboardType="decimal-pad"
          />
        </Card>
      ))}

      <Text style={s.section}>Add an item</Text>
      {items.state.status === "loading" ? (
        <LoadingState message="Loading items..." />
      ) : items.state.status !== "ready" ? (
        <Notice tone="warning" message="The list of items isn't available right now. Connect once to load it, then you can prepare requests offline." />
      ) : (
        <>
          <View style={s.chips}>
            <Pressable onPress={() => setCategory(null)} style={[s.chip, category === null && s.chipOn]} accessibilityRole="button">
              <Text style={[s.chipText, category === null && s.chipTextOn]}>All</Text>
            </Pressable>
            {categories.map((c) => (
              <Pressable key={c} onPress={() => setCategory(c)} style={[s.chip, category === c && s.chipOn]} accessibilityRole="button">
                <Text style={[s.chipText, category === c && s.chipTextOn]}>{c}</Text>
              </Pressable>
            ))}
          </View>
          <Input label="Search items" value={search} onChangeText={setSearch} />
          {choices.length === 0 ? <Text style={s.muted}>No more items match.</Text> : null}
          {choices.map((item) => (
            <Pressable key={item.id} onPress={() => add(item)} accessibilityRole="button" accessibilityLabel={`Add ${item.name}`}>
              <Card variant="outlined">
                <View style={s.rowBetween}>
                  <View style={s.flex}>
                    <Text style={s.name}>{item.name}</Text>
                    <Text style={s.caption}>
                      {categoryLabel(item.category)} · {item.unit}
                    </Text>
                  </View>
                  <Text style={s.caption}>Add</Text>
                </View>
              </Card>
            </Pressable>
          ))}
        </>
      )}

      {showProblems && problems.length > 0 ? (
        <Notice tone="error" message={problems.map((p) => p.message).join("\n")} />
      ) : null}
      {error ? <Notice tone="error" message={error} /> : null}
      <Notice tone="info" message="Asking for supplies does not change stock. The founders decide, and stock only changes when they hand the supplies over." />
      <Button label="Submit request" onPress={() => void send()} loading={busy} />
      <Button label="Save draft on this phone" variant="outline" onPress={goBack} disabled={busy} />
    </ScreenContainer>
  );
}
