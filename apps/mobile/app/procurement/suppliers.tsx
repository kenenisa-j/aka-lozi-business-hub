import { useMemo, useRef, useState } from "react";
import { Pressable, StyleSheet, Text, TextInput, View } from "react-native";
import { useLocalSearchParams, useRouter } from "expo-router";
import { Ionicons } from "@expo/vector-icons";
import {
  Badge,
  BrandHeader,
  Button,
  EmptyState,
  ErrorState,
  Input,
  LoadingState,
  Notice,
  ScreenContainer,
} from "@/components/ui";
import { useSafeBack } from "@/hooks/use-safe-back";
import { useBusinessResource } from "@/features/dashboard/use-business-resource";
import { describeProcurementError, procurementPaths } from "@/features/procurement/api";
import { ScreenHeading, procurementStyles } from "@/features/procurement/components";
import type { Supplier } from "@/features/procurement/model";
import {
  parseSupplierDetails,
  parseSupplierEnvelope,
  parseSupplierList,
} from "@/features/procurement/parsers";
import {
  requestDraftStore,
  useFocusReload,
  useProcurementContext,
  useRequestDraft,
} from "@/features/procurement/state";
import { connectivity } from "@/offline/connectivity";
import { colors, radius, spacing, typography } from "@/theme";

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

/**
 * Page 29 — Supplier Selection. Lists the business's real suppliers
 * (GET suppliers). Adding a supplier uses POST suppliers and needs a
 * connection: a supplier must exist in AKA LOZI before it can be ordered from.
 */
export default function SupplierSelectionScreen() {
  const router = useRouter();
  const goBack = useSafeBack("/procurement");
  const { mode } = useLocalSearchParams<{ mode?: string }>();
  const selecting = mode === "select";
  const draft = useRequestDraft();
  const { businessId, canManage, request } = useProcurementContext();
  const [reloadToken, reload] = useFocusReload();
  const [query, setQuery] = useState("");
  const [expanded, setExpanded] = useState<string | null>(null);
  const [adding, setAdding] = useState(false);

  const suppliers = useBusinessResource(
    businessId ? procurementPaths.suppliers(businessId) : null,
    parseSupplierList,
    reloadToken,
  );

  const filtered = useMemo(() => {
    if (suppliers.state.status !== "ready") return [];
    const q = query.trim().toLowerCase();
    return suppliers.state.data.filter(
      (s) =>
        s.status !== "archived" &&
        (!q ||
          s.name.toLowerCase().includes(q) ||
          (s.phone ?? "").includes(q) ||
          (s.email ?? "").toLowerCase().includes(q)),
    );
  }, [suppliers.state, query]);

  const choose = (supplier: Supplier) => {
    if (!selecting) {
      setExpanded((id) => (id === supplier.id ? null : supplier.id));
      return;
    }
    if (supplier.status !== "active") return;
    requestDraftStore.patch({ supplierId: supplier.id, supplierName: supplier.name });
    goBack();
  };

  return (
    <ScreenContainer contentStyle={styles.content}>
      <BrandHeader onBack={goBack} />
      <ScreenHeading
        title={selecting ? "Select Supplier" : "Suppliers"}
        subtitle={
          selecting
            ? "Choose who will supply this request."
            : "Businesses AKA LOZI buys from"
        }
      />

      <View style={styles.search}>
        <Ionicons name="search" size={18} color={colors.textMuted} />
        <TextInput
          value={query}
          onChangeText={setQuery}
          placeholder="Search by name, phone or email"
          placeholderTextColor={colors.textMuted}
          style={styles.searchInput}
          accessibilityLabel="Search suppliers"
        />
      </View>

      {canManage && !adding ? (
        <Button label="+ Add Supplier" variant="outline" onPress={() => setAdding(true)} />
      ) : null}
      {adding ? (
        <AddSupplierForm
          onCancel={() => setAdding(false)}
          onCreated={(supplier) => {
            setAdding(false);
            reload();
            if (selecting && draft) {
              requestDraftStore.patch({ supplierId: supplier.id, supplierName: supplier.name });
              goBack();
            }
          }}
          create={async (body) =>
            parseSupplierEnvelope(
              await request(procurementPaths.suppliers(businessId ?? ""), {
                method: "POST",
                body,
              }),
            )
          }
        />
      ) : null}

      {suppliers.state.status === "loading" ? (
        <LoadingState message="Loading suppliers..." />
      ) : suppliers.state.status === "forbidden" ? (
        <EmptyState icon="lock-closed-outline" title="Access restricted" description={suppliers.state.message} />
      ) : suppliers.state.status === "error" ? (
        <ErrorState message={suppliers.state.message} onRetry={reload} />
      ) : filtered.length === 0 ? (
        <EmptyState
          icon="storefront-outline"
          title={query ? "No matching suppliers" : "No suppliers yet"}
          description={
            query
              ? "Try another name or number."
              : canManage
                ? "Add the first supplier AKA LOZI buys from."
                : "Suppliers will appear here once they are added."
          }
        />
      ) : (
        <View style={procurementStyles.list}>
          {filtered.map((supplier) => {
            const selected = draft?.supplierId === supplier.id;
            const inactive = supplier.status !== "active";
            return (
              <View key={supplier.id}>
                <Pressable
                  onPress={() => choose(supplier)}
                  accessibilityRole="button"
                  accessibilityState={{ selected, disabled: selecting && inactive }}
                  style={({ pressed }) => [
                    styles.row,
                    selected && selecting && styles.rowSelected,
                    pressed && styles.pressed,
                    selecting && inactive && styles.rowDisabled,
                  ]}
                >
                  <View style={styles.avatar}>
                    <Text style={styles.avatarText}>{supplier.name.slice(0, 1).toUpperCase()}</Text>
                  </View>
                  <View style={styles.flex}>
                    <Text style={styles.name}>{supplier.name}</Text>
                    <Text style={procurementStyles.muted} numberOfLines={1}>
                      {[supplier.phone, supplier.email].filter(Boolean).join(" · ") ||
                        "No contact details"}
                    </Text>
                  </View>
                  {inactive ? (
                    <Badge label={supplier.status === "inactive" ? "Inactive" : "Archived"} tone="neutral" />
                  ) : selecting ? (
                    <Ionicons
                      name={selected ? "radio-button-on" : "radio-button-off"}
                      size={22}
                      color={selected ? colors.brandPrimary : colors.textMuted}
                    />
                  ) : (
                    <Ionicons
                      name={expanded === supplier.id ? "chevron-up" : "chevron-down"}
                      size={18}
                      color={colors.textMuted}
                    />
                  )}
                </Pressable>
                {!selecting && expanded === supplier.id && businessId ? (
                  <SupplierDetailsPanel businessId={businessId} supplier={supplier} />
                ) : null}
              </View>
            );
          })}
        </View>
      )}
    </ScreenContainer>
  );
}

function SupplierDetailsPanel({ businessId, supplier }: { businessId: string; supplier: Supplier }) {
  const details = useBusinessResource(
    procurementPaths.supplier(businessId, supplier.id),
    parseSupplierDetails,
    0,
  );
  return (
    <View style={styles.panel}>
      {supplier.taxNumber ? <Detail label="Tax number (TIN)" value={supplier.taxNumber} /> : null}
      {supplier.registrationNumber ? (
        <Detail label="Registration" value={supplier.registrationNumber} />
      ) : null}
      {supplier.notes ? <Detail label="Notes" value={supplier.notes} /> : null}
      {details.state.status === "ready" ? (
        <>
          {details.state.data.contacts.map((c) => (
            <Detail
              key={c.id}
              label={c.isPrimary ? "Main contact" : "Contact"}
              value={[c.fullName, c.title, c.phone, c.email].filter(Boolean).join(" · ")}
            />
          ))}
          {details.state.data.addresses.map((a) => (
            <Detail
              key={a.id}
              label={`${a.addressType[0]?.toUpperCase() ?? ""}${a.addressType.slice(1)} address`}
              value={[a.line1, a.city, a.country].filter(Boolean).join(", ")}
            />
          ))}
          {details.state.data.contacts.length === 0 && details.state.data.addresses.length === 0 ? (
            <Text style={procurementStyles.muted}>No contacts or addresses saved.</Text>
          ) : null}
        </>
      ) : details.state.status === "loading" ? (
        <Text style={procurementStyles.muted}>Loading details...</Text>
      ) : (
        <Text style={procurementStyles.muted}>Details couldn&apos;t be loaded.</Text>
      )}
    </View>
  );
}

function Detail({ label, value }: { label: string; value: string }) {
  return (
    <View style={styles.detail}>
      <Text style={procurementStyles.muted}>{label}</Text>
      <Text style={styles.detailValue}>{value}</Text>
    </View>
  );
}

function AddSupplierForm({
  onCancel,
  onCreated,
  create,
}: {
  onCancel: () => void;
  onCreated: (supplier: Supplier) => void;
  create: (body: Record<string, unknown>) => Promise<Supplier>;
}) {
  const [name, setName] = useState("");
  const [phone, setPhone] = useState("");
  const [email, setEmail] = useState("");
  const [taxNumber, setTaxNumber] = useState("");
  const [notes, setNotes] = useState("");
  const [errors, setErrors] = useState<{ name?: string; email?: string }>({});
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const busyRef = useRef(false);

  const save = async () => {
    const found: typeof errors = {};
    if (!name.trim()) found.name = "Enter the supplier's name.";
    if (email.trim() && !EMAIL.test(email.trim())) found.email = "Enter a valid email or leave it empty.";
    setErrors(found);
    if (Object.keys(found).length > 0 || busyRef.current) return;
    if (!connectivity.get().online) {
      setError("You're offline. Connect to add a supplier.");
      return;
    }
    busyRef.current = true;
    setBusy(true);
    setError(null);
    try {
      const supplier = await create({
        name: name.trim(),
        phone: phone.trim() || null,
        email: email.trim() || null,
        taxNumber: taxNumber.trim() || null,
        notes: notes.trim() || null,
      });
      onCreated(supplier);
    } catch (caught) {
      setError(describeProcurementError(caught));
    } finally {
      busyRef.current = false;
      setBusy(false);
    }
  };

  return (
    <View style={procurementStyles.card}>
      <Text style={styles.formTitle}>New supplier</Text>
      <Input label="Supplier name" value={name} onChangeText={setName} maxLength={300} errorText={errors.name} />
      <Input label="Phone (optional)" value={phone} onChangeText={setPhone} keyboardType="phone-pad" maxLength={80} />
      <Input
        label="Email (optional)"
        value={email}
        onChangeText={setEmail}
        keyboardType="email-address"
        autoCapitalize="none"
        maxLength={320}
        errorText={errors.email}
      />
      <Input label="Tax number / TIN (optional)" value={taxNumber} onChangeText={setTaxNumber} maxLength={200} />
      <Input label="Notes (optional)" value={notes} onChangeText={setNotes} multiline maxLength={4000} />
      {error ? <Notice tone="error" message={error} /> : null}
      <View style={styles.formActions}>
        <View style={styles.flex}>
          <Button label="Cancel" variant="ghost" onPress={onCancel} disabled={busy} />
        </View>
        <View style={styles.flex}>
          <Button label="Save Supplier" onPress={() => void save()} loading={busy} disabled={busy} />
        </View>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  content: { gap: spacing.lg },
  flex: { flex: 1 },
  pressed: { opacity: 0.8 },
  search: {
    flexDirection: "row",
    alignItems: "center",
    gap: spacing.sm,
    paddingHorizontal: spacing.md,
    borderRadius: radius.lg,
    borderWidth: 1,
    borderColor: colors.border,
    backgroundColor: colors.surface,
  },
  searchInput: { ...typography.body, color: colors.textPrimary, flex: 1, paddingVertical: spacing.sm },
  row: {
    flexDirection: "row",
    alignItems: "center",
    gap: spacing.md,
    padding: spacing.md,
    borderRadius: radius.lg,
    borderWidth: 1,
    borderColor: colors.border,
    backgroundColor: colors.surface,
  },
  rowSelected: { borderColor: colors.brandPrimary, backgroundColor: colors.brandPrimarySoft },
  rowDisabled: { opacity: 0.55 },
  avatar: {
    width: 40,
    height: 40,
    borderRadius: 20,
    backgroundColor: colors.goldSoft,
    alignItems: "center",
    justifyContent: "center",
  },
  avatarText: { ...typography.h3, color: colors.goldStrong },
  name: { ...typography.bodyMedium, fontWeight: "600", color: colors.textPrimary },
  panel: {
    marginTop: -spacing.xs,
    padding: spacing.md,
    gap: spacing.sm,
    borderBottomLeftRadius: radius.lg,
    borderBottomRightRadius: radius.lg,
    backgroundColor: colors.surfaceMuted,
  },
  detail: { gap: 2 },
  detailValue: { ...typography.body, color: colors.textPrimary },
  formTitle: { ...typography.h3, color: colors.textPrimary },
  formActions: { flexDirection: "row", gap: spacing.md },
});
