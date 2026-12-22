/**
 * Procurement data as returned by the existing backend routes
 * (/api/v1/businesses/{businessId}/suppliers, purchase-orders, ...).
 *
 * Business mapping used by the app:
 * - "Purchase request"  = a purchase order in status pending_approval. The
 *   backend creates every order this way and snapshots the three founders who
 *   must approve it.
 * - "Purchase order"    = an order all three founders approved (approved,
 *   partially_received, received).
 * - "Delivery"          = a goods receipt recorded against an approved order;
 *   partial deliveries are allowed and the backend refuses more than is left.
 */

export type PurchaseOrderStatus =
  | "pending_approval"
  | "approved"
  | "rejected"
  | "partially_received"
  | "received"
  | "cancelled";

export type ApprovalDecision = "pending" | "approved" | "rejected";

export const PROCUREMENT_CATEGORIES = [
  "peanuts",
  "packaging_materials",
  "jars_and_lids",
  "labels",
  "other_raw_materials",
  "production_equipment",
  "maintenance_materials",
  "other_business_supplies",
] as const;
/** Categories are managed by each business, so any text is allowed. */
export type ProcurementCategory = string;

export interface Supplier {
  id: string;
  name: string;
  status: "active" | "inactive" | "archived";
  registrationNumber: string | null;
  taxNumber: string | null;
  email: string | null;
  phone: string | null;
  notes: string | null;
  createdAt: string;
}

export interface SupplierContact {
  id: string;
  fullName: string;
  title: string | null;
  email: string | null;
  phone: string | null;
  isPrimary: boolean;
}

export interface SupplierAddress {
  id: string;
  addressType: string;
  line1: string;
  city: string | null;
  country: string | null;
}

export interface SupplierDetails {
  supplier: Supplier;
  contacts: SupplierContact[];
  addresses: SupplierAddress[];
}

export interface PurchaseOrder {
  id: string;
  supplierId: string | null;
  orderNumber: string;
  status: PurchaseOrderStatus;
  orderDate: string;
  expectedDate: string | null;
  currency: string;
  subtotal: string;
  discountAmount: string;
  taxAmount: string;
  totalAmount: string;
  notes: string | null;
  createdByUserId: string;
  approvedAt: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface PurchaseOrderListItem {
  purchaseOrder: PurchaseOrder;
  supplierName: string;
}

export interface PurchaseOrderItem {
  id: string;
  lineNumber: number;
  category: ProcurementCategory;
  inventoryItemId: string | null;
  ledgerAccountId: string;
  description: string;
  quantity: string;
  unit: string;
  unitPrice: string;
  discountAmount: string;
  taxAmount: string;
  lineTotal: string;
}

export interface PurchaseOrderApproval {
  id: string;
  founderUserId: string;
  decision: ApprovalDecision;
  comment: string | null;
  decidedAt: string | null;
}

export interface PurchaseOrderDetails {
  purchaseOrder: PurchaseOrder;
  items: PurchaseOrderItem[];
  approvals: PurchaseOrderApproval[];
}

export interface GoodsReceiptRecord {
  id: string;
  purchaseOrderId: string;
  orderNumber: string;
  receiptDate: string;
  receivedByUserId: string | null;
  createdAt: string;
}

export interface SupplierHistory {
  supplier: Supplier;
  purchaseOrders: PurchaseOrder[];
  goodsReceipts: GoodsReceiptRecord[];
}

export interface LedgerAccountOption {
  id: string;
  code: string;
  name: string;
  accountType: string;
  systemKey: string | null;
  isActive: boolean;
}
