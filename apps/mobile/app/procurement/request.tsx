import { useEffect, useMemo, useRef, useState } from "react";
import { Alert, Pressable, StyleSheet, Text, TextInput, View } from "react-native";
import { useRouter } from "expo-router";
import { Ionicons } from "@expo/vector-icons";
import {
  BrandHeader,
  Button,
  EmptyState,
  Input,
  Notice,
  ScreenContainer,
  DateField,
} from "@/components/ui";
import { useSafeBack } from "@/hooks/use-safe-back";
import { useBusinessResource } from "@/features/dashboard/use-business-resource";
import {
  describeProcurementError,
  hasErrors,
  lineEstimate,
  newIdempotencyKey,
  procurementPaths,
  purchaseOrderBody,
  sendOrQueue,
  sumAmounts,
  validatePurchaseRequest,
  type RequestErrors,
} from "@/features/procurement/api";
import { CategoryPicker } from "@/features/procurement/CategoryPicker";
import { Chips, ScreenHeading, SectionHeader, procurementStyles } from "@/features/procurement/components";
import {
  type LedgerAccountOption,
} from "@/features/procurement/model";
import { parseLedgerAccounts, parsePurchaseOrderDetails } from "@/features/procurement/parsers";
import {
  defaultLedgerAccount,
  usableLedgerAccounts,
} from "@/features/procurement/presentation";
import {
  requestDraftStore,
  useProcurementContext,
  useRequestDraft,
} from "@/features/procurement/state";
import { todayIsoDate } from "@/features/expenses/validation";
import { formatMoney } from "@/lib/format";
import { colors, radius, spacing, typography } from "@/theme";

type Result =
  | { kind: "sent"; purchaseOrderId: string; orderNumber: string }
  | { kind: "queued" };

/** Page 28 — Purchase Request. Creates a purchase order that waits for all three founders. */
export default function PurchaseRequestScreen() {
  const router = useRouter();
  const goBack = useSafeBack("/procurement");
  const draft = useRequestDraft();
  const { businessId, canManage, request } = useProcurementContext();
  const [errors, setErrors] = useState<RequestErrors>({});
  const [serverError, setServerError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const busyRef = useRef(false);
  const [result, setResult] = useState<Result | null>(null);

  const accountsRes = useBusinessResource(
    businessId ? procurementPaths.ledgerAccounts(businessId) : null,
    parseLedgerAccounts,
    0,
  );
  const accounts = useMemo(
    () => (accountsRes.state.status === "ready" ? accountsRes.state.data : []),
    [accountsRes.state],
  );
  const usable = useMemo(() => usableLedgerAccounts(accounts), [accounts]);

  // Fill in the default account for lines that don't have one yet.
  useEffect(() => {
    if (!draft || accounts.length === 0) return;
    for (const line of draft.lines) {
      if (!line.ledgerAccountId) {
        const account = defaultLedgerAccount(line.category, accounts);
        if (account) requestDraftStore.setLine(line.key, { ledgerAccountId: account.id });
      }
    }
  }, [draft, accounts]);

  if (!canManage) {
    return (
      <ScreenContainer>
        <BrandHeader onBack={goBack} />
        <EmptyState
          icon="lock-closed-outline"
          title="Not available for your role"
          description="Founders, managers and accountants can create purchase requests."
        />
      </ScreenContainer>
    );
  }

  if (result) {
    return (
      <ScreenContainer contentStyle={styles.resultContent}>
        <BrandHeader />
        <View style={styles.resultIcon}>
          <Ionicons
            name={result.kind === "sent" ? "paper-plane" : "cloud-offline-outline"}
            size={34}
            color={result.kind === "sent" ? colors.brandPrimary : colors.goldStrong}
          />
        </View>
        <Text style={styles.resultTitle}>
          {result.kind === "sent" ? "Request Sent for Approval" : "Saved on This Phone"}
        </Text>
        {result.kind === "sent" ? (
          <Notice
            tone="success"
            title={result.orderNumber}
            message="AKA LOZI received the request. All three founders must approve it before it becomes a purchase order."
          />
        ) : (
          <Notice
            tone="warning"
            title="Not sent yet"
            message="You're offline. The request is saved on this phone and will be sent automatically when you're back online. Founders can't see it until then."
          />
        )}
        {result.kind === "sent" ? (
          <Button
            label="View Request"
            onPress={() =>
              router.replace({
                pathname: "/procurement/order/[purchaseOrderId]",
                params: { purchaseOrderId: result.purchaseOrderId },
              })
            }
          />
        ) : (
          <Button label="See Waiting Changes" onPress={() => router.replace("/sync")} />
        )}
        <Button
          label="Back to Procurement"
          variant="secondary"
          onPress={() => router.replace("/procurement")}
        />
      </ScreenContainer>
    );
  }

  if (!draft) {
    return (
      <ScreenContainer>
        <BrandHeader onBack={goBack} />
        <EmptyState
          icon="document-text-outline"
          title="No request in progress"
          description="Start a new purchase request."
          actionLabel="New Purchase Request"
          onAction={() => requestDraftStore.start()}
        />
      </ScreenContainer>
    );
  }

  const today = todayIsoDate();
  const estimates = draft.lines.map((l) => lineEstimate(l.quantity.trim(), l.unitPrice.trim()));
  const total = sumAmounts(estimates.filter((e): e is string => e !== null));

  const submit = () => {
    const found = validatePurchaseRequest(draft, today);
    setErrors(found);
    setServerError(null);
    if (hasErrors(found)) return;
    Alert.alert(
      "Send for approval?",
      `${draft.lines.length} item${draft.lines.length === 1 ? "" : "s"}${draft.supplierName ? ` from ${draft.supplierName}` : ""}, estimated ${formatMoney(total, "ETB")}. All three founders will be asked to approve.`,
      [
        { text: "Not yet", style: "cancel" },
        { text: "Send", onPress: () => void send() },
      ],
    );
  };

  const send = async () => {
    if (busyRef.current || !businessId) return;
    busyRef.current = true;
    setBusy(true);
    try {
      const outcome = await sendOrQueue(
        request,
        {
          businessId,
          method: "POST",
          path: procurementPaths.orders(businessId),
          body: purchaseOrderBody(draft, today) as Record<string, unknown>,
          idempotencyKey: newIdempotencyKey(),
          tag: "procurement.request",
          refId: null,
        },
        {
          title: `Purchase request: ${draft.title.trim()}`,
          subtitle: `${formatMoney(total, "ETB")} · ${draft.supplierName ?? "No supplier yet"}`,
        },
      );
      if (outcome.kind === "sent") {
        const details = parsePurchaseOrderDetails(outcome.payload);
        setResult({
          kind: "sent",
          purchaseOrderId: details.purchaseOrder.id,
          orderNumber: details.purchaseOrder.orderNumber,
        });
      } else {
        setResult({ kind: "queued" });
      }
      requestDraftStore.clear();
    } catch (caught) {
      setServerError(describeProcurementError(caught));
    } finally {
      busyRef.current = false;
      setBusy(false);
    }
  };

  return (
    <ScreenContainer contentStyle={styles.content}>
      <BrandHeader onBack={busy ? undefined : goBack} />
      <ScreenHeading
        title="Purchase Request"
        subtitle="Describe what the business needs. All three founders approve before anything is ordered."
      />

      <View style={procurementStyles.card}>
        <Input
          label="Request title"
          value={draft.title}
          onChangeText={(title) => requestDraftStore.patch({ title })}
          placeholder="e.g. Peanuts for January production"
          maxLength={200}
          errorText={errors.title}
        />
        <Input
          label="Why is this needed?"
          value={draft.reason}
          onChangeText={(reason) => requestDraftStore.patch({ reason })}
          placeholder="Purpose of the purchase"
          multiline
          maxLength={1500}
          errorText={errors.reason}
        />
        <DateField
          label="Required by (optional)"
          value={draft.requiredDate}
          onChange={(requiredDate) => requestDraftStore.patch({ requiredDate })}
          optional
          minimumDate={new Date()}
          errorText={errors.requiredDate}
          helperText="The date you need the items by."
        />
      </View>

      <SectionHeader title="Supplier (optional)" />
      <Pressable
        onPress={() => router.push({ pathname: "/procurement/suppliers", params: { mode: "select" } })}
        accessibilityRole="button"
        style={[styles.supplierBox, errors.supplier ? styles.boxError : null]}
      >
        <Ionicons name="storefront-outline" size={22} color={colors.brandPrimary} />
        <View style={styles.flex}>
          <Text style={styles.supplierName}>{draft.supplierName ?? "No supplier yet"}</Text>
          <Text style={procurementStyles.muted}>
            {draft.supplierName ? "Tap to change" : "Optional. You can choose one later."}
          </Text>
        </View>
        <Ionicons name="chevron-forward" size={18} color={colors.textMuted} />
      </Pressable>

      <SectionHeader
        title="Requested items"
        actionLabel="+ Add item"
        onAction={() => requestDraftStore.addLine()}
      />
      {errors.lines ? <Text style={styles.errorText}>{errors.lines}</Text> : null}
      {accountsRes.state.status === "error" || accountsRes.state.status === "forbidden" ? (
        <Notice
          tone="warning"
          message="The list of accounts couldn't be loaded, so items can't be booked yet. Connect and try again."
        />
      ) : null}

      {draft.lines.map((line, index) => (
        <View key={line.key} style={[procurementStyles.card, errors.lineErrors?.[line.key] ? styles.boxError : null]}>
          <View style={styles.lineHeader}>
            <Text style={styles.lineTitle}>Item {index + 1}</Text>
            {draft.lines.length > 1 ? (
              <Pressable
                onPress={() => requestDraftStore.removeLine(line.key)}
                accessibilityRole="button"
                accessibilityLabel={`Remove item ${index + 1}`}
                hitSlop={8}
              >
                <Ionicons name="trash-outline" size={18} color={colors.danger} />
              </Pressable>
            ) : null}
          </View>
          <Input
            label="Item"
            value={line.description}
            onChangeText={(description) => requestDraftStore.setLine(line.key, { description })}
            placeholder="e.g. Raw peanuts, grade A"
            maxLength={500}
          />
          <Text style={styles.fieldLabel}>Category</Text>
          <CategoryPicker
            value={line.category}
            onChange={(category) =>
              requestDraftStore.setLine(line.key, {
                category,
                ledgerAccountId: defaultLedgerAccount(category, accounts)?.id ?? null,
              })
            }
          />
          <View style={styles.twoCols}>
            <View style={styles.flex}>
              <SmallField
                label="Quantity"
                value={line.quantity}
                onChange={(quantity) => requestDraftStore.setLine(line.key, { quantity })}
                placeholder="0"
                numeric
              />
            </View>
            <View style={styles.flex}>
              <SmallField
                label="Unit"
                value={line.unit}
                onChange={(unit) => requestDraftStore.setLine(line.key, { unit })}
                placeholder="kg, pcs"
              />
            </View>
          </View>
          <SmallField
            label="Estimated unit price (ETB)"
            value={line.unitPrice}
            onChange={(unitPrice) =>
              requestDraftStore.setLine(line.key, { unitPrice: unitPrice.replace(/[\s,]/g, "") })
            }
            placeholder="0.00"
            numeric
          />
          <AccountPicker
            accounts={usable}
            selectedId={line.ledgerAccountId}
            onSelect={(ledgerAccountId) => requestDraftStore.setLine(line.key, { ledgerAccountId })}
          />
          <View style={styles.lineTotal}>
            <Text style={procurementStyles.muted}>Estimated line total</Text>
            <Text style={styles.lineTotalValue}>
              {estimates[index] ? formatMoney(estimates[index], "ETB") : "—"}
            </Text>
          </View>
          {errors.lineErrors?.[line.key] ? (
            <Text style={styles.errorText}>{errors.lineErrors[line.key]}</Text>
          ) : null}
        </View>
      ))}

      <View style={styles.totalCard}>
        <Text style={styles.totalLabel}>Total estimated cost</Text>
        <Text style={styles.totalValue}>{formatMoney(total, "ETB")}</Text>
      </View>

      <View style={procurementStyles.card}>
        <Input
          label="Additional notes (optional)"
          value={draft.notes}
          onChangeText={(notes) => requestDraftStore.patch({ notes })}
          placeholder="Anything the founders or supplier should know"
          multiline
          maxLength={2000}
        />
      </View>

      {serverError ? <Notice tone="error" title="Not sent" message={serverError} /> : null}

      <Button label="Submit Request" onPress={submit} loading={busy} disabled={busy} />
    </ScreenContainer>
  );
}

function SmallField({
  label,
  value,
  onChange,
  placeholder,
  numeric = false,
}: {
  label: string;
  value: string;
  onChange: (v: string) => void;
  placeholder: string;
  numeric?: boolean;
}) {
  return (
    <View style={styles.smallField}>
      <Text style={styles.fieldLabel}>{label}</Text>
      <TextInput
        value={value}
        onChangeText={onChange}
        placeholder={placeholder}
        placeholderTextColor={colors.textMuted}
        keyboardType={numeric ? "decimal-pad" : "default"}
        style={styles.smallInput}
        accessibilityLabel={label}
        maxLength={32}
      />
    </View>
  );
}

function AccountPicker({
  accounts,
  selectedId,
  onSelect,
}: {
  accounts: readonly LedgerAccountOption[];
  selectedId: string | null;
  onSelect: (id: string) => void;
}) {
  if (accounts.length === 0) return null;
  return (
    <View style={styles.smallField}>
      <Text style={styles.fieldLabel}>Booked to</Text>
      <Chips<string>
        options={accounts.map((a) => ({ id: a.id, label: `${a.code} ${a.name}` }))}
        value={selectedId ?? ""}
        onChange={onSelect}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  content: { gap: spacing.lg },
  flex: { flex: 1 },
  supplierBox: {
    flexDirection: "row",
    alignItems: "center",
    gap: spacing.md,
    padding: spacing.md,
    borderRadius: radius.lg,
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.brandBorder,
  },
  supplierName: { ...typography.bodyMedium, fontWeight: "600", color: colors.textPrimary },
  boxError: { borderColor: colors.danger },
  errorText: { ...typography.caption, color: colors.danger },
  lineHeader: { flexDirection: "row", justifyContent: "space-between", alignItems: "center" },
  lineTitle: { ...typography.label, color: colors.textSecondary },
  fieldLabel: { ...typography.label, color: colors.textSecondary },
  twoCols: { flexDirection: "row", gap: spacing.md },
  smallField: { gap: 4 },
  smallInput: {
    ...typography.body,
    color: colors.textPrimary,
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: radius.md,
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.sm,
    backgroundColor: colors.background,
  },
  lineTotal: {
    flexDirection: "row",
    justifyContent: "space-between",
    borderTopWidth: 1,
    borderTopColor: colors.border,
    paddingTop: spacing.sm,
  },
  lineTotalValue: { ...typography.bodyMedium, fontWeight: "700", color: colors.textPrimary },
  totalCard: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
    padding: spacing.md,
    borderRadius: radius.lg,
    backgroundColor: colors.brandPrimary,
  },
  totalLabel: { ...typography.label, color: colors.textOnBrandSoft },
  totalValue: { ...typography.h2, color: colors.textOnBrand },
  resultContent: { gap: spacing.lg, flexGrow: 1 },
  resultIcon: {
    alignSelf: "center",
    width: 72,
    height: 72,
    borderRadius: 36,
    backgroundColor: colors.brandPrimarySoft,
    alignItems: "center",
    justifyContent: "center",
  },
  resultTitle: { ...typography.h1, color: colors.textPrimary, textAlign: "center" },
});
