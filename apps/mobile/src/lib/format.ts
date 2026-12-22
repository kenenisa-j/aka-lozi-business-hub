/**
 * Formats a backend decimal string (e.g. "12345.50", "-3.00") with thousands
 * separators. Uses string operations only, so amounts are never rounded through
 * floating point. Returns the input unchanged if it is not a plain decimal.
 */
export function formatDecimalAmount(value: string): string {
  const match = /^(-?)(\d+)(?:\.(\d+))?$/.exec(value.trim());
  if (!match) {
    return value;
  }
  const [, sign = "", whole = "0", fraction] = match;
  const grouped = whole.replace(/\B(?=(\d{3})+(?!\d))/g, ",");
  return `${sign}${grouped}${fraction !== undefined ? `.${fraction}` : ""}`;
}

/** "ETB 12,345.50" */
export function formatMoney(amount: string, currency: string): string {
  return `${currency} ${formatDecimalAmount(amount)}`;
}

/** True when a decimal string represents zero ("0", "0.00", "-0.00"). */
export function isZeroDecimal(value: string): boolean {
  return /^-?0+(?:\.0+)?$/.test(value.trim());
}

const DATE_ONLY = /^(\d{4})-(\d{2})-(\d{2})$/;
const MONTHS = [
  "Jan", "Feb", "Mar", "Apr", "May", "Jun",
  "Jul", "Aug", "Sep", "Oct", "Nov", "Dec",
];

/** Formats "YYYY-MM-DD" or an ISO timestamp as "17 Dec 2026" without timezone shifts for date-only values. */
export function formatDate(value: string | null | undefined): string {
  if (!value) {
    return "—";
  }
  const dateOnly = DATE_ONLY.exec(value);
  if (dateOnly) {
    const [, y, m, d] = dateOnly;
    const month = MONTHS[Number(m) - 1];
    return month ? `${Number(d)} ${month} ${y}` : value;
  }
  const parsed = new Date(value);
  if (Number.isNaN(parsed.getTime())) {
    return value;
  }
  const month = MONTHS[parsed.getMonth()] ?? "";
  return `${parsed.getDate()} ${month} ${parsed.getFullYear()}`;
}

/** ISO timestamp -> "17 Dec 2026 · 3:05 PM" in device local time; date-only input falls back to formatDate. */
export function formatDateTime(value: string | null | undefined): string {
  if (!value || DATE_ONLY.test(value)) {
    return formatDate(value);
  }
  const parsed = new Date(value);
  if (Number.isNaN(parsed.getTime())) {
    return value;
  }
  const hours = parsed.getHours();
  const minutes = String(parsed.getMinutes()).padStart(2, "0");
  const period = hours >= 12 ? "PM" : "AM";
  const hour12 = hours % 12 === 0 ? 12 : hours % 12;
  return `${formatDate(value)} · ${hour12}:${minutes} ${period}`;
}

/** "pending_approval" -> "Pending approval" */
export function humanizeEnum(value: string): string {
  const spaced = value.replace(/_/g, " ").trim();
  return spaced.charAt(0).toUpperCase() + spaced.slice(1);
}
