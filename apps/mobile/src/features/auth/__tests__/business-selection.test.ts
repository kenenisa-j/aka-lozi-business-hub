import type { BusinessMembershipSummary } from "@/types/api";
import {
  requiresBusinessSelection,
  selectableMemberships,
} from "@/features/auth/business-selection";

function membership(
  businessId: string,
  businessStatus: BusinessMembershipSummary["businessStatus"] = "active",
): BusinessMembershipSummary {
  return {
    businessId,
    businessName: `Business ${businessId}`,
    businessSlug: businessId,
    businessStatus,
    role: "partner",
    ownershipShares: 1,
    ownershipPercentage: 33.33,
    joinedAt: null,
  };
}

describe("business selection", () => {
  it("excludes archived businesses from the selectable list", () => {
    const result = selectableMemberships([
      membership("a"),
      membership("b", "archived"),
      membership("c", null),
    ]);
    expect(result.map((m) => m.businessId)).toEqual(["a", "c"]);
  });

  it("does not require a choice with zero or one selectable workspace", () => {
    expect(requiresBusinessSelection([], null)).toBe(false);
    expect(requiresBusinessSelection([membership("a")], null)).toBe(false);
    expect(
      requiresBusinessSelection([membership("a"), membership("b", "archived")], null),
    ).toBe(false);
  });

  it("requires a choice with several workspaces and nothing selected", () => {
    expect(requiresBusinessSelection([membership("a"), membership("b")], null)).toBe(true);
  });

  it("is satisfied once a selectable workspace is chosen", () => {
    expect(requiresBusinessSelection([membership("a"), membership("b")], "b")).toBe(false);
  });

  it("still requires a choice when the stored selection is no longer selectable", () => {
    const memberships = [membership("a"), membership("b"), membership("c", "archived")];
    expect(requiresBusinessSelection(memberships, "c")).toBe(true);
    expect(requiresBusinessSelection(memberships, "gone")).toBe(true);
  });
});
