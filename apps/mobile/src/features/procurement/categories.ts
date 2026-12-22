import { useCallback, useMemo, useState } from "react";
import { useAuth } from "@/features/auth/AuthProvider";
import { useBusinessResource } from "@/features/dashboard/use-business-resource";
import { businessBase } from "@/features/procurement/api";
import { CATEGORY_ICONS, CATEGORY_LABELS } from "@/features/procurement/presentation";
import { PROCUREMENT_CATEGORIES } from "@/features/procurement/model";
import { ApiClientError } from "@/services/api-client";

/** Item categories each business manages (starts with eight, founders add more). */
export interface ItemCategory {
  id: string;
  key: string;
  name: string;
  isActive: boolean;
}

export const categoryPaths = {
  list: (b: string) => `${businessBase(b)}/item-categories`,
  one: (b: string, id: string) => `${businessBase(b)}/item-categories/${encodeURIComponent(id)}`,
};

export function parseItemCategories(payload: unknown): ItemCategory[] {
  const list =
    typeof payload === "object" && payload !== null && Array.isArray((payload as { categories?: unknown }).categories)
      ? ((payload as { categories: unknown[] }).categories as unknown[])
      : null;
  if (!list) {
    const error = new Error("AKA LOZI sent an unexpected category response.");
    error.name = "InvalidPayloadError";
    throw error;
  }
  return list.flatMap((raw): ItemCategory[] => {
    if (typeof raw !== "object" || raw === null) return [];
    const r = raw as Record<string, unknown>;
    if (typeof r.id !== "string" || typeof r.key !== "string" || typeof r.name !== "string") return [];
    return [{ id: r.id, key: r.key, name: r.name, isActive: r.isActive !== false }];
  });
}

/** Readable name for a category key even when the list hasn't loaded. */
export function categoryName(key: string, categories: readonly ItemCategory[] = []): string {
  const found = categories.find((c) => c.key === key);
  if (found) return found.name;
  const known = (CATEGORY_LABELS as Record<string, string>)[key];
  if (known) return known;
  const spaced = key.replace(/_/g, " ").trim();
  return spaced ? spaced.charAt(0).toUpperCase() + spaced.slice(1) : "Other";
}

export function categoryIcon(key: string): string {
  return (CATEGORY_ICONS as Record<string, string>)[key] ?? "pricetag-outline";
}

/**
 * The categories to offer: the business's own list when loaded, otherwise the
 * original eight so forms still work offline on a first launch.
 */
export function useItemCategories(reloadToken = 0) {
  const { activeMembership, authorizedRequest } = useAuth();
  const businessId = activeMembership?.businessId ?? null;
  const role = activeMembership?.role ?? null;
  const [localToken, setLocalToken] = useState(0);
  const res = useBusinessResource(
    businessId ? categoryPaths.list(businessId) : null,
    parseItemCategories,
    reloadToken + localToken,
  );

  const all = useMemo<ItemCategory[]>(
    () =>
      res.state.status === "ready"
        ? res.state.data
        : PROCUREMENT_CATEGORIES.map((key) => ({
            id: key,
            key,
            name: categoryName(key),
            isActive: true,
          })),
    [res.state],
  );
  const active = useMemo(() => all.filter((c) => c.isActive), [all]);

  /** Adds a category (partners and managers). Returns its key. */
  const add = useCallback(
    async (name: string): Promise<string> => {
      if (!businessId) throw new Error("No business selected.");
      const result = await authorizedRequest<{ category: ItemCategory }>(categoryPaths.list(businessId), {
        method: "POST",
        body: { name },
      });
      setLocalToken((n) => n + 1);
      return result.category.key;
    },
    [authorizedRequest, businessId],
  );

  return {
    status: res.state.status,
    all,
    active,
    canManage: role === "partner" || role === "manager",
    labelOf: (key: string) => categoryName(key, all),
    add,
  };
}

export function describeCategoryError(error: unknown): string {
  if (error instanceof ApiClientError) {
    if (error.isConnectivityError) return "Connect to the internet to add a new category.";
    if (error.status === 403) return "Only partners and managers can add categories.";
    return error.message.replace(/^(Conflict|Forbidden|Not found):\s*/i, "");
  }
  return "Couldn't add the category. Please try again.";
}
