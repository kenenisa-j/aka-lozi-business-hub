import { useRef, useState } from "react";
import { Alert, StyleSheet, Text, View } from "react-native";
import { useLocalSearchParams, useRouter } from "expo-router";
import {
  BrandHeader,
  Button,
  EmptyState,
  ErrorState,
  Input,
  LoadingState,
  Notice,
  ScreenContainer,
  DateField,
} from "@/components/ui";
import { useSafeBack } from "@/hooks/use-safe-back";
import { useBusinessResource } from "@/features/dashboard/use-business-resource";
import { inventoryPaths } from "@/features/inventory/data";
import { useInventoryContext } from "@/features/inventory/components";
import { parseInventoryItemDetails } from "@/features/inventory/parsers";
import { CONSUMPTION_PURPOSES, type ConsumptionPurpose } from "@/features/inventory/presentation";
import {
  PRICE_PATTERN,
  QUANTITY_PATTERN,
  compareQuantity,
  describeProcurementError,
  isPositiveQuantity,
  newIdempotencyKey,
  sendOrQueue,
} from "@/features/procurement/api";
import { Chips, InfoRow, ScreenHeading, procurementStyles } from "@/features/procurement/components";
import { formatQuantity } from "@/features/procurement/presentation";
import { useFocusReload } from "@/features/procurement/state";
import { todayIsoDate } from "@/features/expenses/validation";
import { formatDate } from "@/lib/format";
import { colors, spacing, typography } from "@/theme";

type Mode = "add" | "use" | "remove";
const MODES = [
  { id: "add", label: "Add stock" },
  { id: "use", label: "Use stock" },
  { id: "remove", label: "Remove / correct" },
] as const;
const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;

/**
 * Page 38 — Add Stock. Each mode is its own backend operation (all safe to
 * repeat, so they can be saved on the phone while offline):
 * - Add stock, first time    → POST opening-stock
 * - Add stock, later         → POST adjustments (increase, reason required)
 * - Use stock                → POST consumptions
 * - Remove / correct         → POST adjustments (decrease, reason required)
 * Stock bought from a supplier is added by recording the delivery in
 * Procurement, never here.
 */
export default function AddStockScreen() {
  const router = useRouter();
  const goBack = useSafeBack("/inventory/items");
  const { itemId } = useLocalSearchParams<{ itemId: string }>();
  const { businessId, canManage, request } = useInventoryContext();
  const [reloadToken, reload] = useFocusReload();
  const item = useBusinessResource(
    businessId && itemId ? inventoryPaths.item(businessId, itemId) : null,
    parseInventoryItemDetails,
    reloadToken,
  );

  const [mode, setMode] = useState<Mode>("add");
  const [quantity, setQuantity] = useState("");
  const [unitCost, setUnitCost] = useState("");
  const [entryDate, setEntryDate] = useState(todayIsoDate());
  const [reference, setReference] = useState("");
  const [reason, setReason] = useState("");
  const [purpose, setPurpose] = useState<ConsumptionPurpose>("internal_use");
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const busyRef = useRef(false);
  const [done, setDone] = useState<{ queued: boolean; balance: string | null } | null>(null);

  if (done) {
    return (
      <ScreenContainer contentStyle={styles.content}>
        <BrandHeader />
        <ScreenHeading title={done.queued ? "Not Sent Yet" : "Stock Recorded"} />
        {done.queued ? (
          <Notice
            tone="warning"
            title="Saved on this phone"
            message="You're offline. This will be sent automatically when you're back online. Stock and accounts change only after AKA LOZI receives it."
          />
        ) : (
          <Notice
            tone="success"
            message={
              done.balance
                ? `AKA LOZI recorded it. Stock on hand is now ${formatQuantity(done.balance)}.`
                : "AKA LOZI recorded it."
            }
          />
        )}
        <Button
          label="Back to Item"
          onPress={() =>
            router.replace({ pathname: "/inventory/item/[itemId]", params: { itemId: itemId ?? "" } })
          }
        />
        <Button label="Back to Inventory" variant="outline" onPress={() => router.replace("/inventory")} />
      </ScreenContainer>
    );
  }

  if (item.state.status === "loading") {
    return (
      <ScreenContainer>
        <BrandHeader onBack={goBack} />
        <LoadingState message="Loading item..." />
      </ScreenContainer>
    );
  }
  if (item.state.status !== "ready") {
    return (
      <ScreenContainer>
        <BrandHeader onBack={goBack} />
        {item.state.status === "forbidden" ? (
          <EmptyState icon="lock-closed-outline" title="Access restricted" description={item.state.message} />
        ) : (
          <ErrorState message={item.state.message} onRetry={reload} />
        )}
      </ScreenContainer>
    );
  }

  const data = item.state.data;
  if (!canManage || !data.isActive) {
    return (
      <ScreenContainer contentStyle={styles.content}>
        <BrandHeader onBack={goBack} />
        <ScreenHeading title="Stock" subtitle={data.name} />
        <Notice
          tone="info"
          message={
            !data.isActive
              ? "This item is inactive, so stock can't be changed."
              : "Founders and managers record stock changes."
          }
        />
      </ScreenContainer>
    );
  }

  const firstStock = data.movementCount === 0;
  const operation =
    mode === "add" ? (firstStock ? "opening" : "increase") : mode === "use" ? "consume" : "decrease";
  const needsReason = operation !== "opening";

  const validate = () => {
    const found: Record<string, string> = {};
    const q = quantity.trim();
    if (!QUANTITY_PATTERN.test(q) || !isPositiveQuantity(q)) {
      found.quantity = "Enter a quantity above zero (up to 3 decimals).";
    } else if ((operation === "consume" || operation === "decrease") && compareQuantity(q, data.currentBalance) > 0) {
      found.quantity = `There's only ${formatQuantity(data.currentBalance)} ${data.baseUnit} in stock.`;
    }
    if (unitCost.trim() && !PRICE_PATTERN.test(unitCost.trim())) {
      found.unitCost = "Enter a price with up to 2 decimals.";
    }
    const d = entryDate.trim();
    if (!ISO_DATE.test(d)) found.date = "Use the format YYYY-MM-DD.";
    else if (d > todayIsoDate()) found.date = "The date can't be in the future.";
    if (needsReason && !reason.trim()) {
      found.reason =
        operation === "increase"
          ? "Say where this stock came from."
          : operation === "consume"
            ? "Say what the stock was used for."
            : "Explain why the stock is being removed.";
    }
    return found;
  };

  const submit = () => {
    const found = validate();
    setErrors(found);
    setError(null);
    if (Object.keys(found).length > 0) return;
    const verb =
      operation === "consume" ? "Use" : operation === "decrease" ? "Remove" : "Add";
    Alert.alert(
      `${verb} ${quantity.trim()} ${data.baseUnit}?`,
      `${data.name} · ${formatDate(entryDate.trim())}. This is recorded in the stock history and can't be edited later.`,
      [
        { text: "Check again", style: "cancel" },
        { text: "Confirm", onPress: () => void send() },
      ],
    );
  };

  const send = async () => {
    if (busyRef.current || !businessId) return;
    busyRef.current = true;
    setBusy(true);
    const qty = quantity.trim();
    const common = {
      quantity: qty,
      entryDate: entryDate.trim(),
      reference: reference.trim() || null,
      ...(unitCost.trim() ? { unitCost: unitCost.trim() } : {}),
    };
    const call =
      operation === "opening"
        ? { path: inventoryPaths.openingStock(businessId, data.id), body: { ...common, reason: reason.trim() || null } }
        : operation === "increase"
          ? {
              path: inventoryPaths.adjustments(businessId, data.id),
              body: { ...common, direction: "increase", reason: reason.trim() },
            }
          : operation === "decrease"
            ? {
                path: inventoryPaths.adjustments(businessId, data.id),
                body: { ...common, direction: "decrease", reason: reason.trim() },
              }
            : {
                path: inventoryPaths.consumptions(businessId, data.id),
                body: { ...common, purpose, reason: reason.trim() },
              };
    try {
      const outcome = await sendOrQueue<{ currentBalance?: string }>(
        request,
        {
          businessId,
          method: "POST",
          path: call.path,
          body: call.body as Record<string, unknown>,
          idempotencyKey: newIdempotencyKey(),
          tag: "inventory.stock",
          refId: data.id,
        },
        {
          title: `${mode === "add" ? "Add" : mode === "use" ? "Use" : "Remove"} stock: ${data.name}`,
          subtitle: `${qty} ${data.baseUnit}`,
        },
      );
      setDone({
        queued: outcome.kind === "queued",
        balance:
          outcome.kind === "sent" && typeof outcome.payload?.currentBalance === "string"
            ? `${outcome.payload.currentBalance} ${data.baseUnit}`
            : null,
      });
    } catch (caught) {
      setError(describeProcurementError(caught));
    } finally {
      busyRef.current = false;
      setBusy(false);
    }
  };

  return (
    <ScreenContainer contentStyle={styles.content}>
      <BrandHeader onBack={busy ? undefined : goBack} />
      <ScreenHeading title="Stock" subtitle={data.name} />

      <View style={procurementStyles.card}>
        <InfoRow label="Current stock" value={`${formatQuantity(data.currentBalance)} ${data.baseUnit}`} />
        <InfoRow label="Unit" value={data.baseUnit} />
      </View>

      <Chips<Mode> options={MODES} value={mode} onChange={(m) => { setMode(m); setErrors({}); setError(null); }} />

      {mode === "add" ? (
        <Notice
          tone="info"
          message={
            firstStock
              ? "This is the first stock record for this item (opening stock). It can only be recorded once."
              : "Use this for stock that didn't come from a supplier order, such as a count correction. Stock bought from a supplier is added by recording the delivery in Procurement."
          }
        />
      ) : null}

      <View style={procurementStyles.card}>
        <Input
          label={`Quantity (${data.baseUnit})`}
          value={quantity}
          onChangeText={(v) => setQuantity(v.replace(/[\s,]/g, ""))}
          keyboardType="decimal-pad"
          placeholder="0"
          maxLength={20}
          errorText={errors.quantity}
        />
        {mode !== "use" && mode !== "remove" ? (
          <Input
            label="Cost per unit in ETB (optional)"
            value={unitCost}
            onChangeText={(v) => setUnitCost(v.replace(/[\s,]/g, ""))}
            keyboardType="decimal-pad"
            placeholder="0.00"
            maxLength={20}
            errorText={errors.unitCost}
          />
        ) : null}
        {mode === "use" ? (
          <>
            <Text style={styles.label}>What was it used for?</Text>
            <Chips<ConsumptionPurpose> options={CONSUMPTION_PURPOSES} value={purpose} onChange={setPurpose} />
          </>
        ) : null}
        <Input
          label={needsReason ? "Reason" : "Note (optional)"}
          value={reason}
          onChangeText={setReason}
          placeholder={
            operation === "consume"
              ? "e.g. Roasting batch 14"
              : operation === "increase"
                ? "e.g. Found during stock count"
                : operation === "decrease"
                  ? "e.g. Spoiled in storage"
                  : "e.g. Stock already on hand at start"
          }
          multiline
          maxLength={500}
          errorText={errors.reason}
        />
        <Input
          label="Reference (optional)"
          value={reference}
          onChangeText={setReference}
          placeholder="Batch or document number"
          maxLength={120}
        />
        <DateField label="Date" value={entryDate} onChange={setEntryDate} maximumDate={new Date()} errorText={errors.date} />
      </View>

      {error ? <Notice tone="error" title="Not recorded" message={error} /> : null}
      <Button
        label={mode === "add" ? "Add Stock" : mode === "use" ? "Record Use" : "Remove Stock"}
        onPress={submit}
        loading={busy}
        disabled={busy}
      />
    </ScreenContainer>
  );
}

const styles = StyleSheet.create({
  content: { gap: spacing.lg },
  label: { ...typography.label, color: colors.textSecondary },
});
