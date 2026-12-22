import { useEffect, useMemo, useState } from "react";
import { useAuth } from "@/features/auth/AuthProvider";
import { businessBase } from "@/features/procurement/api";
import type {
  InventoryItemDetails,
  MovementWithItem,
} from "@/features/inventory/model";
import {
  parseInventoryItemDetails,
  parseInventoryItemList,
  parseStockMovements,
} from "@/features/inventory/parsers";
import { describeResourceError } from "@/features/dashboard/use-business-resource";

export const inventoryPaths = {
  items: (b: string) => `${businessBase(b)}/inventory-items`,
  item: (b: string, id: string) => `${businessBase(b)}/inventory-items/${encodeURIComponent(id)}`,
  movements: (b: string, id: string, limit = 100) =>
    `${businessBase(b)}/inventory-items/${encodeURIComponent(id)}/stock-movements?limit=${limit}`,
  openingStock: (b: string, id: string) =>
    `${businessBase(b)}/inventory-items/${encodeURIComponent(id)}/opening-stock`,
  adjustments: (b: string, id: string) =>
    `${businessBase(b)}/inventory-items/${encodeURIComponent(id)}/adjustments`,
  consumptions: (b: string, id: string) =>
    `${businessBase(b)}/inventory-items/${encodeURIComponent(id)}/consumptions`,
};

type Loaded<T> =
  | { key: string; status: "ready"; data: T; savedAt: number | null }
  | { key: string; status: "error"; message: string };

export type AsyncData<T> =
  | { status: "loading" }
  | { status: "ready"; data: T; savedAt: number | null }
  | { status: "error"; message: string };

/**
 * Every inventory figure shown in the app is read from AKA LOZI: the item list
 * (GET inventory-items) plus each item's balance and value (GET
 * inventory-items/{id}). Works offline from the copies saved on this phone.
 */
export function useInventoryItems(
  businessId: string | null,
  reloadToken: number,
): AsyncData<InventoryItemDetails[]> {
  const { cachedRequest } = useAuth();
  const [loaded, setLoaded] = useState<Loaded<InventoryItemDetails[]> | null>(null);
  const key = `${businessId ?? ""}#${reloadToken}`;

  useEffect(() => {
    if (!businessId) return;
    let active = true;
    (async () => {
      const list = await cachedRequest(inventoryPaths.items(businessId));
      const items = parseInventoryItemList(list.payload);
      const details = await Promise.all(
        items.map((item) => cachedRequest(inventoryPaths.item(businessId, item.id))),
      );
      const parsed = details.map((d) => parseInventoryItemDetails(d.payload));
      const times = [list.savedAt, ...details.map((d) => d.savedAt)];
      const savedAt = times.some((t) => t !== null)
        ? Math.min(...times.filter((t): t is number => t !== null))
        : null;
      if (active) setLoaded({ key, status: "ready", data: parsed, savedAt });
    })().catch((error: unknown) => {
      if (!active) return;
      const state = describeResourceError(error);
      setLoaded({
        key,
        status: "error",
        message: "message" in state ? state.message : "Couldn't load inventory.",
      });
    });
    return () => {
      active = false;
    };
  }, [businessId, cachedRequest, key]);

  if (!businessId) return { status: "loading" };
  if (!loaded || loaded.key !== key) {
    // Keep showing the previous result while a refresh runs.
    return loaded && loaded.status === "ready"
      ? { status: "ready", data: loaded.data, savedAt: loaded.savedAt }
      : { status: "loading" };
  }
  return loaded;
}

/** Recent stock movements of the given items, newest first. */
export function useInventoryMovements(
  businessId: string | null,
  items: readonly InventoryItemDetails[] | null,
  reloadToken: number,
): AsyncData<MovementWithItem[]> {
  const { cachedRequest } = useAuth();
  const [loaded, setLoaded] = useState<Loaded<MovementWithItem[]> | null>(null);
  const ids = useMemo(() => (items ? items.map((i) => i.id).join(",") : null), [items]);
  const key = `${ids ?? ""}#${reloadToken}`;

  useEffect(() => {
    if (!businessId || !items) return;
    let active = true;
    Promise.all(
      items.map(async (item) => {
        const { payload, savedAt } = await cachedRequest(inventoryPaths.movements(businessId, item.id));
        const { movements } = parseStockMovements(payload);
        return {
          savedAt,
          rows: movements.map((m) => ({ ...m, itemName: item.name, itemCode: item.itemCode })),
        };
      }),
    )
      .then((parts) => {
        if (!active) return;
        const rows = parts
          .flatMap((p) => p.rows)
          .sort((a, b) => (a.createdAt < b.createdAt ? 1 : a.createdAt > b.createdAt ? -1 : 0));
        const times = parts.map((p) => p.savedAt).filter((t): t is number => t !== null);
        setLoaded({ key, status: "ready", data: rows, savedAt: times.length ? Math.min(...times) : null });
      })
      .catch((error: unknown) => {
        if (!active) return;
        const state = describeResourceError(error);
        setLoaded({
          key,
          status: "error",
          message: "message" in state ? state.message : "Couldn't load stock movements.",
        });
      });
    return () => {
      active = false;
    };
    // `items` identity is captured by `ids`.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [businessId, cachedRequest, key]);

  if (!businessId || !items) return { status: "loading" };
  if (!loaded || loaded.key !== key) {
    return loaded && loaded.status === "ready"
      ? { status: "ready", data: loaded.data, savedAt: loaded.savedAt }
      : { status: "loading" };
  }
  return loaded;
}
