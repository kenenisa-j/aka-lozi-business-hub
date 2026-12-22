import { useState } from "react";
import { Text } from "react-native";
import { useRouter } from "expo-router";
import { BrandHeader, Button, Card, DateField, Input, Notice, ScreenContainer } from "@/components/ui";
import { useAuth } from "@/features/auth/AuthProvider";
import { newClientId } from "@/features/communication/api";
import { useLoadDraft } from "@/features/production/api";
import { draftStore, useDraftState } from "@/features/production/draft-store";
import { emptyDraft } from "@/features/production/model";
import { StepHeader, prodStyles as p } from "@/features/production/ProductionUi";
import { useSafeBack } from "@/hooks/use-safe-back";

function todayIso(): string {
  const d = new Date();
  const mm = String(d.getMonth() + 1).padStart(2, "0");
  const dd = String(d.getDate()).padStart(2, "0");
  return `${d.getFullYear()}-${mm}-${dd}`;
}

/** Page 2 of 8: start a batch. It stays a draft on this phone; stock does not change. */
export default function NewBatchScreen() {
  const goBack = useSafeBack("/production");
  const router = useRouter();
  const { state } = useAuth();
  useLoadDraft();
  const { draft, loaded } = useDraftState();
  const me = state.status === "signedIn" ? state.account.profile?.fullName ?? "" : "";

  if (!loaded) {
    return (
      <ScreenContainer>
        <BrandHeader onBack={goBack} />
        <Text style={p.muted}>Loading...</Text>
      </ScreenContainer>
    );
  }
  return <Form key={draft?.clientBatchId ?? "new"} goBack={goBack} onNext={() => router.push("/production/materials")} me={me} />;
}

function Form({ goBack, onNext, me }: { goBack: () => void; onNext: () => void; me: string }) {
  const { draft } = useDraftState();
  const [date, setDate] = useState(draft?.productionDate ?? todayIso());
  const [product, setProduct] = useState(draft?.productName ?? "Peanut butter");
  const [who, setWho] = useState(draft?.responsibleName ?? me);
  const [notes, setNotes] = useState(draft?.notes ?? "");
  const [error, setError] = useState<string | null>(null);

  const next = () => {
    if (!product.trim()) return setError("Enter the product being made.");
    if (!date) return setError("Choose the production date.");
    if (!who.trim()) return setError("Enter who is responsible for this batch.");
    setError(null);
    const change = { productName: product.trim(), productionDate: date, responsibleName: who.trim(), notes };
    if (draft) draftStore.update((d) => ({ ...d, ...change }));
    else draftStore.start({ ...emptyDraft(newClientId(), date, who.trim()), ...change });
    onNext();
  };

  return (
    <ScreenContainer contentStyle={p.content} keyboardAware>
      <BrandHeader onBack={goBack} />
      <Text style={p.title} accessibilityRole="header">
        New production batch
      </Text>
      <StepHeader step={1} />
      <Card variant="muted">
        <Text style={p.name}>Batch number</Text>
        <Text style={p.muted}>
          {draft?.batchNumber ?? "A unique number is given when the batch reaches AKA LOZI."}
        </Text>
      </Card>
      <DateField label="Production date" value={date} onChange={setDate} maximumDate={new Date()} />
      <Input label="Product being produced" value={product} onChangeText={setProduct} />
      <Input label="Responsible person" value={who} onChangeText={setWho} />
      <Input label="Production notes (optional)" value={notes} onChangeText={setNotes} multiline />
      {error ? <Notice tone="error" message={error} /> : null}
      <Notice tone="info" message="This is a draft. Stock only changes when you complete the batch at the end." />
      <Button label="Next: materials used" onPress={next} />
    </ScreenContainer>
  );
}
