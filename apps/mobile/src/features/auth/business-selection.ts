import type { BusinessMembershipSummary } from "@/types/api";

/**
 * Workspaces the user can actually open: memberships returned by
 * /api/auth/me whose business is not archived.
 */
export function selectableMemberships(
  memberships: readonly BusinessMembershipSummary[],
): BusinessMembershipSummary[] {
  return memberships.filter((m) => m.businessStatus !== "archived");
}

/**
 * The workspace picker (Section 1, Page 6) is required when the user can open
 * more than one workspace and has not chosen one during this session. With a
 * single workspace there is nothing to choose, so it is selected automatically.
 */
export function requiresBusinessSelection(
  memberships: readonly BusinessMembershipSummary[],
  selectedBusinessId: string | null,
): boolean {
  const selectable = selectableMemberships(memberships);
  if (selectable.length <= 1) return false;
  return !selectable.some((m) => m.businessId === selectedBusinessId);
}
