import type { ApprovalInboxItem } from "@/features/dashboard/parsers";
import type { BusinessMemberLookup } from "@/features/approvals/parsers";
import { formatDate } from "@/lib/format";

/** "just now", "5m ago", "3h ago", "2d ago", else a date. Future times show the date. */
export function formatRelativeTime(iso: string | null, now: Date = new Date()): string {
  if (!iso) return "—";
  const then = new Date(iso);
  if (Number.isNaN(then.getTime())) return formatDate(iso);
  const seconds = Math.floor((now.getTime() - then.getTime()) / 1000);
  if (seconds < 0) return formatDate(iso);
  if (seconds < 60) return "just now";
  const minutes = Math.floor(seconds / 60);
  if (minutes < 60) return `${minutes}m ago`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours}h ago`;
  const days = Math.floor(hours / 24);
  if (days < 7) return `${days}d ago`;
  return formatDate(iso);
}

export interface ActionItem {
  key: string;
  kind: "approval";
  expenseId: string;
  title: string;
  description: string;
  amount: string;
  currency: string;
  occurredAt: string | null;
}

/**
 * Real, current action items: expense revisions awaiting *this* founder's
 * decision (the inbox already excludes stale rounds). Not stored notifications:
 * they disappear once decided, and have no read/unread state.
 */
export function actionItemsFromInbox(items: readonly ApprovalInboxItem[]): ActionItem[] {
  return items.map((item) => ({
    key: item.approvalId,
    kind: "approval",
    expenseId: item.expenseId,
    title: "Expense awaiting your approval",
    description: `${item.description || "Expense"} · ${item.referenceNumber}`,
    amount: item.amount,
    currency: item.currency,
    occurredAt: item.submittedAt,
  }));
}

/** Other members of the business, sorted by name (the signed-in user excluded). */
export function contactableMembers(
  members: readonly BusinessMemberLookup[],
  currentUserId: string | null,
): BusinessMemberLookup[] {
  return members
    .filter((member) => member.userId !== currentUserId)
    .sort((a, b) => a.fullName.localeCompare(b.fullName));
}

export function initials(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  const first = parts[0]?.charAt(0) ?? "?";
  const last = parts.length > 1 ? (parts[parts.length - 1]?.charAt(0) ?? "") : "";
  return `${first}${last}`.toUpperCase();
}
