import type { MemberRole } from "@/types/api";

export function isSalesOperator(role: MemberRole | null | undefined): boolean {
  return role === "sales_operator";
}

export interface SellableProduct {
  id: string;
  inventoryItemId: string;
  name: string;
  sizeLabel: string;
  unitLabel: string;
  isActive: boolean;
  /** Current price in ETB, or null when none has been set. */
  price: string | null;
  currency: string;
  /** Finished jars on hand when the list was loaded. */
  stockOnHand: string;
}

export interface OperatorInvite {
  id: string;
  label: string | null;
  codeHint: string;
  status: "active" | "accepted" | "revoked" | "expired";
  expiresAt: string;
}

export interface SalesOperator {
  userId: string;
  fullName: string;
  status: "invited" | "active" | "suspended" | "removed";
}

type Rec = Record<string, unknown>;

function invalid(what: string): Error {
  const error = new Error(`AKA LOZI sent an unexpected ${what} response.`);
  error.name = "InvalidPayloadError";
  return error;
}

function list(payload: unknown, key: string, what: string): Rec[] {
  if (typeof payload !== "object" || payload === null) throw invalid(what);
  const value = (payload as Rec)[key];
  if (!Array.isArray(value)) throw invalid(what);
  return value.filter((row): row is Rec => typeof row === "object" && row !== null);
}

const str = (v: unknown): string | null => (typeof v === "string" ? v : null);

export function parseSellableProducts(payload: unknown): SellableProduct[] {
  return list(payload, "products", "product").flatMap((r) => {
    const id = str(r.id);
    const name = str(r.name);
    const sizeLabel = str(r.sizeLabel);
    if (!id || !name || !sizeLabel) return [];
    return [
      {
        id,
        inventoryItemId: str(r.inventoryItemId) ?? "",
        name,
        sizeLabel,
        unitLabel: str(r.unitLabel) ?? "jar",
        isActive: r.isActive !== false,
        price: str(r.price),
        currency: str(r.currency) ?? "ETB",
        stockOnHand: str(r.stockOnHand) ?? "0",
      },
    ];
  });
}

const INVITE_STATUSES = ["active", "accepted", "revoked", "expired"] as const;

export function parseOperatorInvites(payload: unknown): OperatorInvite[] {
  return list(payload, "invites", "invitation").flatMap((r) => {
    const id = str(r.id);
    const status = INVITE_STATUSES.find((s) => s === r.status);
    const expiresAt = str(r.expiresAt);
    if (!id || !status || !expiresAt) return [];
    return [{ id, label: str(r.label), codeHint: str(r.codeHint) ?? "", status, expiresAt }];
  });
}

const MEMBER_STATUSES = ["invited", "active", "suspended", "removed"] as const;

export function parseSalesOperators(payload: unknown): SalesOperator[] {
  return list(payload, "operators", "team").flatMap((r) => {
    const userId = str(r.userId);
    const status = MEMBER_STATUSES.find((s) => s === r.status);
    if (!userId || !status) return [];
    return [{ userId, fullName: str(r.fullName) ?? "Sales operator", status }];
  });
}

export function productTitle(product: Pick<SellableProduct, "name" | "sizeLabel">): string {
  return `${product.name} ${product.sizeLabel}`;
}

/** Normal people write "150" or "150.5"; the server needs a plain amount. */
export function isValidPriceInput(value: string): boolean {
  return /^\d{1,12}(?:\.\d{1,2})?$/.test(value.trim()) && Number(value) > 0;
}

export const INVITE_STATUS_LABELS: Record<OperatorInvite["status"], string> = {
  active: "Waiting to be used",
  accepted: "Used",
  revoked: "Cancelled",
  expired: "Expired",
};
