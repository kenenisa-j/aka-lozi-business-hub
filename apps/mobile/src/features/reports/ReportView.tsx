import { useState } from "react";
import { RefreshControl, Share, Text, View } from "react-native";
import { useRouter } from "expo-router";
import { BrandHeader, Button, Card, DateField, ErrorState, LoadingState, Notice, ScreenContainer } from "@/components/ui";
import { useAuth } from "@/features/auth/AuthProvider";
import { useClosingOverview } from "@/features/cash/api";
import { Chips, s, todayIso } from "@/features/cash/CashUi";
import { CATEGORY_LABELS } from "@/features/stock-requests/model";
import { useProducts } from "@/features/sales/api";
import { productTitle } from "@/features/sales/model";
import { fetchExport, useReport, type ReportFilters } from "@/features/reports/api";
import { NA, SECTION_TITLES, SECTIONS, barShares, group, periodRange, presentReport, type Section } from "@/features/reports/present";
import { useSafeBack } from "@/hooks/use-safe-back";
import { useConnectivity } from "@/offline/connectivity";
import { StyleSheet } from "react-native";
import { colors, radius, spacing, typography } from "@/theme";

const PERIODS = [
  { value: "today", label: "Today" }, { value: "yesterday", label: "Yesterday" }, { value: "7d", label: "Last 7 days" }, { value: "30d", label: "Last 30 days" },
  { value: "month", label: "This month" }, { value: "prev_month", label: "Last month" }, { value: "custom", label: "Pick dates" },
] as const;
const PAYMENTS = [{ value: null, label: "Any payment" }, { value: "cash", label: "Cash" }, { value: "bank_transfer", label: "Bank transfer" }, { value: "mobile_money", label: "Mobile money" }] as const;

const FOR_ROLE: Record<string, readonly Section[]> = {
  partner: SECTIONS.filter((x) => x !== "dashboard"),
  manager: ["sales", "products", "operators", "production", "inventory"],
  sales_operator: ["sales", "products", "cash"],
};

/** One report screen: filters, figures, charts, tables, notes, and export. Used for the overview and every section. */
export function ReportView({ section }: { section: Section }) {
  const goBack = useSafeBack(section === "dashboard" ? "/(tabs)/more" : "/reports");
  const router = useRouter();
  const { activeMembership, authorizedRequest } = useAuth();
  const { online } = useConnectivity();
  const role = activeMembership?.role ?? "staff";
  const businessId = activeMembership?.businessId ?? null;
  const today = todayIso();
  const [preset, setPreset] = useState<string | null>("7d");
  const [from, setFrom] = useState(today);
  const [to, setTo] = useState(today);
  const [payment, setPayment] = useState<string | null>(null);
  const [operatorId, setOperatorId] = useState<string | null>(null);
  const [productId, setProductId] = useState<string | null>(null);
  const [category, setCategory] = useState<string | null>(null);
  const [reload, setReload] = useState(0);
  const [exporting, setExporting] = useState(false);
  const [exportError, setExportError] = useState<string | null>(null);

  const range = (preset && preset !== "custom" ? periodRange(preset, today) : null) ?? { from, to };
  const filters: ReportFilters = { ...range, paymentMethod: payment, operatorId: role === "partner" || role === "manager" ? operatorId : null, productId, category };
  const report = useReport(section, filters, reload);
  const operatorList = useClosingOverview(today, 0);
  const products = useProducts(0);
  const founderLike = role === "partner" || role === "manager";

  const exportFile = async () => {
    if (!businessId) return;
    setExporting(true);
    setExportError(null);
    try {
      const file = await fetchExport(authorizedRequest, businessId, section, filters);
      await Share.share({ title: file.fileName, message: file.body });
    } catch {
      setExportError("The export needs a connection. Connect and try again.");
    } finally {
      setExporting(false);
    }
  };

  const savedAt = report.state.status === "ready" ? report.state.savedAt ?? null : null;
  const showSales = section === "sales" || section === "products" || section === "dashboard";

  return (
    <ScreenContainer contentStyle={s.content} refreshControl={<RefreshControl refreshing={report.isRefreshing} onRefresh={() => setReload((n) => n + 1)} />}>
      <BrandHeader onBack={goBack} />
      <Text style={s.title} accessibilityRole="header">{section === "dashboard" ? "Reports" : SECTION_TITLES[section]}</Text>

      <Chips options={PERIODS} value={preset} onChange={setPreset} />
      {preset === "custom" ? (
        <>
          <DateField label="From" value={from} onChange={setFrom} maximumDate={new Date()} />
          <DateField label="To" value={to} onChange={setTo} maximumDate={new Date()} />
        </>
      ) : null}
      {showSales ? <Chips options={PAYMENTS} value={payment} onChange={setPayment} /> : null}
      {founderLike && showSales && operatorList.state.status === "ready" && operatorList.state.data.operators.length > 0 ? (
        <Chips options={[{ value: null as string | null, label: "All operators" }, ...operatorList.state.data.operators.map((o) => ({ value: o.operatorId as string | null, label: o.operatorName }))]} value={operatorId} onChange={setOperatorId} />
      ) : null}
      {(section === "sales" || section === "products" || section === "dashboard") && products.state.status === "ready" && products.state.data.length > 0 ? (
        <Chips options={[{ value: null as string | null, label: "All products" }, ...products.state.data.map((p) => ({ value: p.id as string | null, label: productTitle(p) }))]} value={productId} onChange={setProductId} />
      ) : null}
      {section === "inventory" ? (
        <Chips options={[{ value: null as string | null, label: "All categories" }, ...Object.keys(CATEGORY_LABELS).map((k) => ({ value: k as string | null, label: CATEGORY_LABELS[k] ?? k }))]} value={category} onChange={setCategory} />
      ) : null}

      {!online || savedAt ? (
        <Notice tone="warning" message={savedAt ? `This is the copy saved on this phone at ${new Date(savedAt).toLocaleString()}. It may be out of date.` : "You're offline. Showing the last copy saved on this phone, which may be out of date."} />
      ) : null}

      {report.state.status === "loading" ? (
        <LoadingState message="Calculating the report..." />
      ) : report.state.status !== "ready" ? (
        <ErrorState message={report.state.status === "error" ? report.state.message : "This report isn't available for your role."} onRetry={() => setReload((n) => n + 1)} />
      ) : (
        <Content section={section} data={report.state.data} />
      )}

      {section === "dashboard" ? (
        <>
          <Text style={s.section}>More reports</Text>
          <View style={s.list}>
            {(FOR_ROLE[role] ?? FOR_ROLE.manager ?? []).map((x) => (
              <Button key={x} label={SECTION_TITLES[x]} variant="outline" onPress={() => router.push(`/reports/${x}`)} />
            ))}
          </View>
        </>
      ) : (
        <>
          {exportError ? <Notice tone="error" message={exportError} /> : null}
          <Button label="Share as a spreadsheet file (CSV)" variant="outline" onPress={() => void exportFile()} loading={exporting} disabled={!online} />
          {section === "sales" ? <Button label="See the sales behind these figures" variant="ghost" onPress={() => router.push(`/reports/records?from=${filters.from}&to=${filters.to}`)} /> : null}
        </>
      )}
    </ScreenContainer>
  );
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
function Content({ section, data }: { section: Section; data: Record<string, any> }) {
  const p = presentReport(section, data);
  return (
    <>
      <Text style={s.caption}>{String(data.from ?? "")} to {String(data.to ?? "")}</Text>
      <View style={s.stats}>
        {p.kpis.map((k) => (
          <Card key={k.label} style={styles.kpi}>
            <Text style={[styles.kpiValue, k.value === NA && styles.na]}>{k.value}</Text>
            <Text style={s.caption}>{k.label}</Text>
            {k.note ? <Text style={s.problem}>{k.note}</Text> : null}
          </Card>
        ))}
      </View>
      {p.charts.map((c) => (c.data.length === 0 ? null : <Bars key={c.title} title={c.title} unit={c.unit} data={c.data} />))}
      {p.tables.map((t) => (
        <View key={t.title} style={s.list}>
          <Text style={s.section}>{t.title}</Text>
          {t.rows.length === 0 ? <Text style={s.muted}>Nothing recorded in this period.</Text> : null}
          {t.rows.map((r, i) => (
            <Card key={`${t.title}-${i}`} variant="outlined">
              <Text style={s.name}>{r[0]}</Text>
              {t.head.slice(1).map((h, j) => (
                <View key={h} style={s.rowBetween}>
                  <Text style={[s.caption, s.flex]}>{h}</Text>
                  <Text style={s.caption}>{r[j + 1]}</Text>
                </View>
              ))}
            </Card>
          ))}
        </View>
      ))}
      {p.notes.map((n) => (<Text key={n} style={s.caption}>{n}</Text>))}
    </>
  );
}

function Bars({ title, unit, data }: { title: string; unit: "etb" | "qty"; data: Array<{ label: string; value: string }> }) {
  const shares = barShares(data);
  return (
    <Card>
      <Text style={s.name}>{title}</Text>
      {data.slice(0, 12).map((d, i) => (
        <View key={`${d.label}-${i}`} style={styles.barRow} accessibilityLabel={`${d.label}: ${group(d.value)}${unit === "etb" ? " ETB" : ""}`}>
          <Text style={styles.barLabel} numberOfLines={1}>{d.label}</Text>
          <View style={styles.barTrack}><View style={[styles.barFill, { width: `${Math.max(shares[i] ?? 0, 0.02) * 100}%` }]} /></View>
          <Text style={styles.barValue}>{group(d.value)}</Text>
        </View>
      ))}
    </Card>
  );
}

const styles = StyleSheet.create({
  kpi: { flexGrow: 1, flexBasis: 150 },
  kpiValue: { ...typography.h3, color: colors.brandPrimary },
  na: { color: colors.textMuted },
  barRow: { flexDirection: "row", alignItems: "center", gap: spacing.sm, paddingVertical: 2 },
  barLabel: { ...typography.caption, color: colors.textSecondary, width: 84 },
  barTrack: { flex: 1, height: 10, borderRadius: radius.pill, backgroundColor: colors.border, overflow: "hidden" },
  barFill: { height: 10, backgroundColor: colors.brandPrimary },
  barValue: { ...typography.caption, color: colors.textPrimary, minWidth: 56, textAlign: "right" },
});
