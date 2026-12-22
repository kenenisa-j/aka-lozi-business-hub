import type {
  ApprovalDecision,
  GoodsReceiptRecord,
  LedgerAccountOption,
  ProcurementCategory,
  PurchaseOrder,
  PurchaseOrderApproval,
  PurchaseOrderDetails,
  PurchaseOrderItem,
  PurchaseOrderListItem,
  PurchaseOrderStatus,
  Supplier,
  SupplierAddress,
  SupplierContact,
  SupplierDetails,
  SupplierHistory,
} from "@/features/procurement/model";

type Rec = Record<string, unknown>;

function invalid(what: string): Error {
  const error = new Error(`AKA LOZI sent an unexpected ${what} response.`);
  error.name = "InvalidPayloadError";
  return error;
}

function isRecord(value: unknown): value is Rec {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function reqStr(r: Rec, key: string, what: string): string {
  const v = r[key];
  if (typeof v !== "string") throw invalid(what);
  return v;
}

function optStr(r: Rec, key: string): string | null {
  const v = r[key];
  return typeof v === "string" ? v : null;
}

/** numeric columns arrive as strings; accept numbers defensively. */
function decimal(r: Rec, key: string, what: string): string {
  const v = r[key];
  if (typeof v === "string" && /^-?\d+(\.\d+)?$/.test(v)) return v;
  if (typeof v === "number" && Number.isFinite(v)) return String(v);
  throw invalid(what);
}

function dateish(r: Rec, key: string, what: string): string {
  const v = r[key];
  if (typeof v === "string") return v;
  throw invalid(what);
}

const PO_STATUSES: readonly PurchaseOrderStatus[] = [
  "pending_approval",
  "approved",
  "rejected",
  "partially_received",
  "received",
  "cancelled",
];

export function parseSupplier(value: unknown): Supplier {
  if (!isRecord(value)) throw invalid("supplier");
  const status = reqStr(value, "status", "supplier");
  if (status !== "active" && status !== "inactive" && status !== "archived") {
    throw invalid("supplier");
  }
  return {
    id: reqStr(value, "id", "supplier"),
    name: reqStr(value, "name", "supplier"),
    status,
    registrationNumber: optStr(value, "registrationNumber"),
    taxNumber: optStr(value, "taxNumber"),
    email: optStr(value, "email"),
    phone: optStr(value, "phone"),
    notes: optStr(value, "notes"),
    createdAt: optStr(value, "createdAt") ?? "",
  };
}

export function parseSupplierList(payload: unknown): Supplier[] {
  if (!isRecord(payload) || !Array.isArray(payload.suppliers)) throw invalid("supplier list");
  return payload.suppliers.map(parseSupplier);
}

export function parseSupplierEnvelope(payload: unknown): Supplier {
  if (!isRecord(payload)) throw invalid("supplier");
  return parseSupplier(payload.supplier);
}

function parseContact(value: unknown): SupplierContact {
  if (!isRecord(value)) throw invalid("supplier contact");
  return {
    id: reqStr(value, "id", "supplier contact"),
    fullName: reqStr(value, "fullName", "supplier contact"),
    title: optStr(value, "title"),
    email: optStr(value, "email"),
    phone: optStr(value, "phone"),
    isPrimary: value.isPrimary === true,
  };
}

function parseAddress(value: unknown): SupplierAddress {
  if (!isRecord(value)) throw invalid("supplier address");
  return {
    id: reqStr(value, "id", "supplier address"),
    addressType: reqStr(value, "addressType", "supplier address"),
    line1: reqStr(value, "line1", "supplier address"),
    city: optStr(value, "city"),
    country: optStr(value, "country"),
  };
}

export function parseSupplierDetails(payload: unknown): SupplierDetails {
  if (!isRecord(payload)) throw invalid("supplier");
  return {
    supplier: parseSupplier(payload.supplier),
    contacts: Array.isArray(payload.contacts) ? payload.contacts.map(parseContact) : [],
    addresses: Array.isArray(payload.addresses) ? payload.addresses.map(parseAddress) : [],
  };
}

export function parsePurchaseOrder(value: unknown): PurchaseOrder {
  if (!isRecord(value)) throw invalid("purchase order");
  const status = reqStr(value, "status", "purchase order") as PurchaseOrderStatus;
  if (!PO_STATUSES.includes(status)) throw invalid("purchase order");
  return {
    id: reqStr(value, "id", "purchase order"),
    supplierId: optStr(value, "supplierId"),
    orderNumber: reqStr(value, "orderNumber", "purchase order"),
    status,
    orderDate: dateish(value, "orderDate", "purchase order"),
    expectedDate: optStr(value, "expectedDate"),
    currency: optStr(value, "currency") ?? "ETB",
    subtotal: decimal(value, "subtotal", "purchase order"),
    discountAmount: decimal(value, "discountAmount", "purchase order"),
    taxAmount: decimal(value, "taxAmount", "purchase order"),
    totalAmount: decimal(value, "totalAmount", "purchase order"),
    notes: optStr(value, "notes"),
    createdByUserId: reqStr(value, "createdByUserId", "purchase order"),
    approvedAt: optStr(value, "approvedAt"),
    createdAt: optStr(value, "createdAt") ?? "",
    updatedAt: optStr(value, "updatedAt") ?? "",
  };
}

export function parsePurchaseOrderList(payload: unknown): PurchaseOrderListItem[] {
  if (!isRecord(payload) || !Array.isArray(payload.purchaseOrders)) {
    throw invalid("purchase order list");
  }
  return payload.purchaseOrders.map((row) => {
    if (!isRecord(row)) throw invalid("purchase order list");
    return {
      purchaseOrder: parsePurchaseOrder(row.purchaseOrder),
      supplierName: typeof row.supplierName === "string" ? row.supplierName : "No supplier yet",
    };
  });
}

function parseItem(value: unknown): PurchaseOrderItem {
  if (!isRecord(value)) throw invalid("purchase order item");
  const category = reqStr(value, "category", "purchase order item") as ProcurementCategory;
  const lineNumber = value.lineNumber;
  return {
    id: reqStr(value, "id", "purchase order item"),
    lineNumber: typeof lineNumber === "number" ? lineNumber : 0,
    category,
    inventoryItemId: optStr(value, "inventoryItemId"),
    ledgerAccountId: reqStr(value, "ledgerAccountId", "purchase order item"),
    description: reqStr(value, "description", "purchase order item"),
    quantity: decimal(value, "quantity", "purchase order item"),
    unit: reqStr(value, "unit", "purchase order item"),
    unitPrice: decimal(value, "unitPrice", "purchase order item"),
    discountAmount: decimal(value, "discountAmount", "purchase order item"),
    taxAmount: decimal(value, "taxAmount", "purchase order item"),
    lineTotal: decimal(value, "lineTotal", "purchase order item"),
  };
}

function parseApproval(value: unknown): PurchaseOrderApproval {
  if (!isRecord(value)) throw invalid("purchase order approval");
  const decision = reqStr(value, "decision", "purchase order approval") as ApprovalDecision;
  if (decision !== "pending" && decision !== "approved" && decision !== "rejected") {
    throw invalid("purchase order approval");
  }
  return {
    id: reqStr(value, "id", "purchase order approval"),
    founderUserId: reqStr(value, "founderUserId", "purchase order approval"),
    decision,
    comment: optStr(value, "comment"),
    decidedAt: optStr(value, "decidedAt"),
  };
}

export function parsePurchaseOrderDetails(payload: unknown): PurchaseOrderDetails {
  if (!isRecord(payload)) throw invalid("purchase order");
  return {
    purchaseOrder: parsePurchaseOrder(payload.purchaseOrder),
    items: Array.isArray(payload.items)
      ? payload.items.map(parseItem).sort((a, b) => a.lineNumber - b.lineNumber)
      : [],
    approvals: Array.isArray(payload.approvals) ? payload.approvals.map(parseApproval) : [],
  };
}

export function parseSupplierHistory(envelope: unknown): SupplierHistory {
  const payload = isRecord(envelope) && isRecord(envelope.history) ? envelope.history : envelope;
  if (!isRecord(payload)) throw invalid("supplier history");
  const receipts: GoodsReceiptRecord[] = Array.isArray(payload.goodsReceipts)
    ? payload.goodsReceipts.map((row) => {
        if (!isRecord(row) || !isRecord(row.receipt)) throw invalid("supplier history");
        return {
          id: reqStr(row.receipt, "id", "goods receipt"),
          purchaseOrderId: reqStr(row.receipt, "purchaseOrderId", "goods receipt"),
          orderNumber: typeof row.orderNumber === "string" ? row.orderNumber : "",
          receiptDate: dateish(row.receipt, "receiptDate", "goods receipt"),
          receivedByUserId: optStr(row.receipt, "receivedByUserId"),
          createdAt: optStr(row.receipt, "createdAt") ?? "",
        };
      })
    : [];
  return {
    supplier: parseSupplier(payload.supplier),
    purchaseOrders: Array.isArray(payload.purchaseOrders)
      ? payload.purchaseOrders.map(parsePurchaseOrder)
      : [],
    goodsReceipts: receipts,
  };
}

export function parseLedgerAccounts(payload: unknown): LedgerAccountOption[] {
  if (!isRecord(payload) || !Array.isArray(payload.accounts)) throw invalid("account list");
  return payload.accounts.filter(isRecord).map((a) => ({
    id: reqStr(a, "id", "account"),
    code: optStr(a, "accountCode") ?? "",
    name: reqStr(a, "name", "account"),
    accountType: reqStr(a, "accountType", "account"),
    systemKey: optStr(a, "systemKey"),
    isActive: a.isActive !== false,
  }));
}
