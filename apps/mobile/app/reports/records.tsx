import { useState } from "react";
import { RefreshControl, Text, View } from "react-native";
import { useLocalSearchParams } from "expo-router";
import { BrandHeader, Card, EmptyState, ErrorState, LoadingState, ScreenContainer } from "@/components/ui";
import { PAYMENT_LABELS } from "@/features/cash/model";
import { s } from "@/features/cash/CashUi";
import { useSalesRecords } from "@/features/reports/api";
import { useSafeBack } from "@/hooks/use-safe-back";
import { formatDate, formatMoney } from "@/lib/format";

/** The original sales behind the sales report, so every figure can be traced. */
export default function SalesRecordsScreen() {
  const goBack = useSafeBack("/reports/sales");
  const params = useLocalSearchParams<{ from?: string; to?: string }>();
  const from = typeof params.from === "string" ? params.from : "";
  const to = typeof params.to === "string" ? params.to : "";
  const [reload, setReload] = useState(0);
  const records = useSalesRecords(from, to, reload);
  return (
    <ScreenContainer contentStyle={s.content} refreshControl={<RefreshControl refreshing={records.isRefreshing} onRefresh={() => setReload((n) => n + 1)} />}>
      <BrandHeader onBack={goBack} />
      <Text style={s.title} accessibilityRole="header">Sales behind the report</Text>
      <Text style={s.caption}>{from} to {to}</Text>
      {records.state.status === "loading" ? (
        <LoadingState message="Loading sales..." />
      ) : records.state.status !== "ready" ? (
        <ErrorState message={records.state.status === "error" ? records.state.message : "Not available."} onRetry={() => setReload((n) => n + 1)} />
      ) : records.state.data.length === 0 ? (
        <EmptyState icon="receipt-outline" title="No sales" description="Nothing was recorded in this period." />
      ) : (
        <View style={s.list}>
          {records.state.data.map((r) => (
            <Card key={r.id} variant="outlined">
              <View style={s.rowBetween}>
                <View style={s.flex}>
                  <Text style={s.name}>{r.saleRef}{r.status === "voided" ? " · voided (not counted)" : ""}</Text>
                  <Text style={s.caption}>{formatDate(r.date)} · {PAYMENT_LABELS[r.paymentMethod] ?? r.paymentMethod}{r.operator ? ` · ${r.operator}` : ""}</Text>
                </View>
                <Text style={s.name}>{formatMoney(r.total, "ETB")}</Text>
              </View>
            </Card>
          ))}
        </View>
      )}
    </ScreenContainer>
  );
}
