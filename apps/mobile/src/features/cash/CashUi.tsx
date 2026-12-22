import { Pressable, Text, View } from "react-native";
import { Badge, type BadgeTone } from "@/components/ui";
import { CLOSING_STATUS_LABELS, HANDOVER_STATUS_LABELS, OUTCOME_LABELS } from "@/features/cash/model";
import { Row, Stat, s } from "@/features/stock-requests/StockUi";

export { Row, Stat, s };

const TONES: Record<string, BadgeTone> = {
  draft: "neutral", submitted: "warning", under_review: "warning", accepted: "success", needs_correction: "danger", reopened: "warning", not_started: "neutral",
  confirmed: "success", partially_confirmed: "warning", disputed: "danger", cancelled: "neutral", balanced: "success", shortage: "danger", overage: "warning",
};

export function ClosingBadge({ status }: { status: string }) {
  return <Badge label={CLOSING_STATUS_LABELS[status] ?? status} tone={TONES[status] ?? "neutral"} />;
}
export function HandoverBadge({ status }: { status: string }) {
  return <Badge label={HANDOVER_STATUS_LABELS[status] ?? status} tone={TONES[status] ?? "neutral"} />;
}
export function OutcomeBadge({ outcome }: { outcome: string | null }) {
  return outcome ? <Badge label={OUTCOME_LABELS[outcome] ?? outcome} tone={TONES[outcome] ?? "neutral"} /> : null;
}

/** A row of choices; the chosen one is highlighted. */
export function Chips<T extends string | null>({ options, value, onChange }: { options: ReadonlyArray<{ value: T; label: string }>; value: T; onChange: (v: T) => void }) {
  return (
    <View style={s.chips}>
      {options.map((o) => (
        <Pressable key={o.label} onPress={() => onChange(o.value)} accessibilityRole="button" accessibilityState={{ selected: value === o.value }} style={[s.chip, value === o.value && s.chipOn]}>
          <Text style={[s.chipText, value === o.value && s.chipTextOn]}>{o.label}</Text>
        </Pressable>
      ))}
    </View>
  );
}

export function todayIso(): string {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

export function shiftDays(iso: string, days: number): string {
  const d = new Date(`${iso}T00:00:00`);
  d.setDate(d.getDate() + days);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}
