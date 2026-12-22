import { randomUUID } from "node:crypto";
import { and, asc, desc, eq, inArray, sql } from "drizzle-orm";
import { db } from "@/db";
import {
  businesses,
  businessMembers,
  chartOfAccounts,
  financialAccounts,
  inventoryItems,
  inventoryStockMovements,
  journalEntries,
  purchaseOrderApprovals,
  purchaseOrderCancellationApprovals,
  purchaseOrderCancellations,
  purchaseOrderItems,
  purchaseOrders,
  supplierAddresses,
  supplierContacts,
  supplierDocuments,
  supplierGoodsReceiptItems,
  supplierGoodsReceipts,
  supplierInvoiceItems,
  supplierInvoices,
  supplierPaymentAllocations,
  supplierPaymentReversals,
  supplierPayments,
  suppliers,
} from "@/db/schema";
import {
  requireBusinessPermission,
  requireBusinessRole,
  writeAuditLog,
  type AuthenticatedContext,
} from "@/lib/auth/authorization";
import {
  postJournalEntryInTransaction,
  reverseJournalEntryInTransaction,
} from "@/lib/finance/ledger";
import { hashCanonicalRequest } from "@/lib/finance/payment-integrity";
import { assertActiveCategories } from "./item-categories";
import {
  calculateProcurementLineAmounts,
  normalizeProcurementMoney,
  normalizeProcurementQuantity,
  prorateProcurementAmount,
  subtractProcurementAmounts,
  sumProcurementAmounts,
} from "./procurement-rules";
import {
  formatScaledBigIntToDecimal,
  parseDecimalToScaledBigInt,
} from "@/lib/finance/money";

type Transaction = Parameters<Parameters<typeof db.transaction>[0]>[0];
type ProcurementCategory = string;
type ApprovalDecision = "approved" | "rejected";

const uuidPattern =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

interface PurchaseOrderItemInput {
  category: ProcurementCategory;
  inventoryItemId: string | null;
  ledgerAccountId: string;
  description: string;
  quantity: string;
  unit: string;
  unitPrice: string;
  discountAmount: string;
  taxAmount: string;
}

interface PurchaseOrderLine {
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
  subtotal: string;
}

function cleanText(value: string | null | undefined, field: string, max: number) {
  const normalized = value?.trim() || null;
  if (normalized && normalized.length > max) {
    throw new Error(`Conflict: ${field} must be ${max} characters or fewer`);
  }
  return normalized;
}

function requiredText(value: string, field: string, max: number) {
  const normalized = value.trim();
  if (!normalized || normalized.length > max) {
    throw new Error(`Conflict: ${field} must be 1 to ${max} characters`);
  }
  return normalized;
}

function validDate(value: string, field: string) {
  const parsed = new Date(`${value}T00:00:00.000Z`);
  if (
    !/^\d{4}-\d{2}-\d{2}$/.test(value) ||
    Number.isNaN(parsed.getTime()) ||
    parsed.toISOString().slice(0, 10) !== value
  ) {
    throw new Error(`Conflict: ${field} must be a valid YYYY-MM-DD date`);
  }
  return value;
}

function normalizeIdempotencyKey(value: string) {
  const key = value.trim();
  if (!key || key.length > 200) {
    throw new Error("Conflict: idempotency key must be 1 to 200 characters");
  }
  return key;
}

function publicRecord<T extends { idempotencyKey?: string; requestHash?: string }>(
  record: T,
) {
  const { idempotencyKey: _key, requestHash: _hash, ...safe } = record;
  return safe;
}

async function lockBusinessAndAuthorize(
  tx: Transaction,
  actor: AuthenticatedContext,
  businessId: string,
  permission = "procurement.manage",
) {
  const [business] = await tx
    .select({ id: businesses.id })
    .from(businesses)
    .where(eq(businesses.id, businessId))
    .for("update");
  if (!business) {
    throw new Error("Not found: business not found");
  }
  await requireBusinessPermission(actor, businessId, permission, tx);
}

async function requirePartners(tx: Transaction, businessId: string) {
  const founders = await tx
    .select({
      userId: businessMembers.userId,
      ownershipShares: businessMembers.ownershipShares,
    })
    .from(businessMembers)
    .where(
      and(
        eq(businessMembers.businessId, businessId),
        eq(businessMembers.role, "partner"),
        eq(businessMembers.status, "active"),
      ),
    )
    .orderBy(asc(businessMembers.userId))
    .for("share");
  if (
    founders.length !== 3 ||
    founders.some((founder) => founder.ownershipShares !== 1)
  ) {
    throw new Error(
      "Conflict: procurement approvals require exactly three active equal-share founders",
    );
  }
  return founders;
}

function normalizePurchaseOrderLines(
  items: readonly PurchaseOrderItemInput[],
): PurchaseOrderLine[] {
  if (items.length < 1 || items.length > 100) {
    throw new Error("Conflict: a purchase order must contain 1 to 100 lines");
  }
  return items.map((item, index) => {
    if (!uuidPattern.test(item.ledgerAccountId)) {
      throw new Error("Conflict: a valid ledger account is required for each item");
    }
    if (item.inventoryItemId && !uuidPattern.test(item.inventoryItemId)) {
      throw new Error("Conflict: inventory item ID is invalid");
    }
    const description = requiredText(item.description, "item description", 500);
    const unit = requiredText(item.unit, "item unit", 32);
    const totals = calculateProcurementLineAmounts({
      quantity: item.quantity,
      unitPrice: item.unitPrice,
      discountAmount: item.discountAmount,
      taxAmount: item.taxAmount,
    });
    if (totals.totalAmount === "0.00") {
      throw new Error("Conflict: purchase order line total must be greater than zero");
    }
    return {
      lineNumber: index + 1,
      category: item.category,
      inventoryItemId: item.inventoryItemId,
      ledgerAccountId: item.ledgerAccountId,
      description,
      quantity: totals.quantity,
      unit,
      unitPrice: totals.unitPrice,
      discountAmount: totals.discountAmount,
      taxAmount: totals.taxAmount,
      lineTotal: totals.totalAmount,
      subtotal: totals.subtotal,
    };
  });
}

async function validatePurchaseOrderLineReferences(
  tx: Transaction,
  businessId: string,
  lines: readonly PurchaseOrderLine[],
) {
  const accountIds = [...new Set(lines.map((line) => line.ledgerAccountId))];
  const accounts = await tx
    .select({
      id: chartOfAccounts.id,
      accountType: chartOfAccounts.accountType,
      isActive: chartOfAccounts.isActive,
    })
    .from(chartOfAccounts)
    .where(
      and(
        eq(chartOfAccounts.businessId, businessId),
        inArray(chartOfAccounts.id, accountIds),
      ),
    );
  if (
    accounts.length !== accountIds.length ||
    accounts.some(
      (account) =>
        !account.isActive ||
        !["asset", "expense"].includes(account.accountType),
    )
  ) {
    throw new Error(
      "Conflict: item ledger accounts must be active asset or expense accounts in this business",
    );
  }

  await assertActiveCategories(
    tx,
    businessId,
    lines.map((line) => line.category),
  );

  const inventoryIds = [
    ...new Set(
      lines
        .map((line) => line.inventoryItemId)
        .filter((id): id is string => Boolean(id)),
    ),
  ];
  if (inventoryIds.length === 0) {
    return;
  }
  const items = await tx
    .select({
      id: inventoryItems.id,
      category: inventoryItems.category,
      baseUnit: inventoryItems.baseUnit,
      isActive: inventoryItems.isActive,
      isStockTracked: inventoryItems.isStockTracked,
    })
    .from(inventoryItems)
    .where(
      and(
        eq(inventoryItems.businessId, businessId),
        inArray(inventoryItems.id, inventoryIds),
      ),
    );
  if (
    items.length !== inventoryIds.length ||
    items.some((item) => !item.isActive || !item.isStockTracked)
  ) {
    throw new Error(
      "Conflict: inventory item references must be active, stock-tracked items in this business",
    );
  }
  for (const line of lines) {
    if (!line.inventoryItemId) continue;
    const item = items.find((candidate) => candidate.id === line.inventoryItemId);
    if (
      !item ||
      item.category !== line.category ||
      item.baseUnit !== line.unit
    ) {
      throw new Error(
        "Conflict: purchase order item category and unit must match its inventory item",
      );
    }
  }
}

async function getPurchaseOrderDetails(
  tx: Transaction,
  purchaseOrderId: string,
  businessId: string,
) {
  const [purchaseOrder] = await tx
    .select()
    .from(purchaseOrders)
    .where(
      and(
        eq(purchaseOrders.id, purchaseOrderId),
        eq(purchaseOrders.businessId, businessId),
      ),
    );
  if (!purchaseOrder) {
    throw new Error("Not found: purchase order not found");
  }
  const [items, approvals] = await Promise.all([
    tx
      .select()
      .from(purchaseOrderItems)
      .where(
        and(
          eq(purchaseOrderItems.purchaseOrderId, purchaseOrderId),
          eq(purchaseOrderItems.businessId, businessId),
        ),
      )
      .orderBy(asc(purchaseOrderItems.lineNumber)),
    tx
      .select()
      .from(purchaseOrderApprovals)
      .where(
        and(
          eq(purchaseOrderApprovals.purchaseOrderId, purchaseOrderId),
          eq(purchaseOrderApprovals.businessId, businessId),
        ),
      )
      .orderBy(asc(purchaseOrderApprovals.founderUserId)),
  ]);
  return {
    purchaseOrder: publicRecord(purchaseOrder),
    items,
    approvals,
  };
}

export async function createSupplier(
  actor: AuthenticatedContext,
  input: {
    businessId: string;
    name: string;
    registrationNumber?: string | null;
    taxNumber?: string | null;
    email?: string | null;
    phone?: string | null;
    notes?: string | null;
  },
) {
  const name = requiredText(input.name, "supplier name", 300);
  const registrationNumber = cleanText(
    input.registrationNumber,
    "registration number",
    200,
  );
  const taxNumber = cleanText(input.taxNumber, "tax number", 200);
  const email = cleanText(input.email, "email", 320);
  const phone = cleanText(input.phone, "phone", 80);
  const notes = cleanText(input.notes, "notes", 4000);
  return db.transaction(async (tx) => {
    await lockBusinessAndAuthorize(tx, actor, input.businessId);
    const [supplier] = await tx
      .insert(suppliers)
      .values({
        businessId: input.businessId,
        name,
        registrationNumber,
        taxNumber,
        email,
        phone,
        notes,
        createdByUserId: actor.userId,
      })
      .returning();
    await writeAuditLog(
      actor,
      {
        businessId: input.businessId,
        action: "procurement.supplier_created",
        entityType: "supplier",
        entityId: supplier.id,
        newValues: {
          name,
          registrationNumber,
          taxNumber,
          email,
          phone,
          status: supplier.status,
        },
      },
      tx,
    );
    return supplier;
  });
}

export async function createInventoryItem(
  actor: AuthenticatedContext,
  input: {
    businessId: string;
    itemCode: string;
    name: string;
    category: ProcurementCategory;
    baseUnit: string;
  },
) {
  const itemCode = requiredText(input.itemCode, "item code", 80);
  const name = requiredText(input.name, "inventory item name", 300);
  const baseUnit = requiredText(input.baseUnit, "base unit", 32);
  return db.transaction(async (tx) => {
    await lockBusinessAndAuthorize(tx, actor, input.businessId);
    await assertActiveCategories(tx, input.businessId, [input.category]);
    const [item] = await tx
      .insert(inventoryItems)
      .values({
        businessId: input.businessId,
        itemCode,
        name,
        category: input.category,
        baseUnit,
        isStockTracked: true,
        isActive: true,
      })
      .returning();
    await writeAuditLog(
      actor,
      {
        businessId: input.businessId,
        action: "procurement.inventory_item_created",
        entityType: "inventory_item",
        entityId: item.id,
        newValues: {
          itemCode,
          name,
          category: item.category,
          baseUnit,
          isStockTracked: item.isStockTracked,
        },
      },
      tx,
    );
    return item;
  });
}

export async function listInventoryItems(
  actor: AuthenticatedContext,
  businessId: string,
) {
  await requireBusinessPermission(actor, businessId, "procurement.view");
  return db
    .select()
    .from(inventoryItems)
    .where(
      and(
        eq(inventoryItems.businessId, businessId),
        eq(inventoryItems.isActive, true),
      ),
    )
    .orderBy(asc(inventoryItems.name));
}

export async function listSuppliers(
  actor: AuthenticatedContext,
  businessId: string,
) {
  await requireBusinessPermission(actor, businessId, "procurement.view");
  return db
    .select()
    .from(suppliers)
    .where(eq(suppliers.businessId, businessId))
    .orderBy(asc(suppliers.name));
}

export async function updateSupplierStatus(
  actor: AuthenticatedContext,
  input: {
    businessId: string;
    supplierId: string;
    status: "active" | "inactive" | "archived";
  },
) {
  return db.transaction(async (tx) => {
    await lockBusinessAndAuthorize(tx, actor, input.businessId);
    const [supplier] = await tx
      .select()
      .from(suppliers)
      .where(
        and(
          eq(suppliers.id, input.supplierId),
          eq(suppliers.businessId, input.businessId),
        ),
      )
      .for("update");
    if (!supplier) throw new Error("Not found: supplier not found");
    if (supplier.status === input.status) return supplier;
    const [updated] = await tx
      .update(suppliers)
      .set({ status: input.status, updatedAt: new Date() })
      .where(eq(suppliers.id, supplier.id))
      .returning();
    await writeAuditLog(
      actor,
      {
        businessId: input.businessId,
        action: "procurement.supplier_status_changed",
        entityType: "supplier",
        entityId: supplier.id,
        oldValues: { status: supplier.status },
        newValues: { status: updated.status },
      },
      tx,
    );
    return updated;
  });
}

export async function addSupplierContact(
  actor: AuthenticatedContext,
  input: {
    businessId: string;
    supplierId: string;
    fullName: string;
    title?: string | null;
    email?: string | null;
    phone?: string | null;
    isPrimary?: boolean;
  },
) {
  return db.transaction(async (tx) => {
    await lockBusinessAndAuthorize(tx, actor, input.businessId);
    const [supplier] = await tx
      .select({ id: suppliers.id })
      .from(suppliers)
      .where(
        and(
          eq(suppliers.id, input.supplierId),
          eq(suppliers.businessId, input.businessId),
        ),
      );
    if (!supplier) throw new Error("Not found: supplier not found");
    const values = {
      businessId: input.businessId,
      supplierId: input.supplierId,
      fullName: requiredText(input.fullName, "contact name", 200),
      title: cleanText(input.title, "contact title", 200),
      email: cleanText(input.email, "contact email", 320),
      phone: cleanText(input.phone, "contact phone", 80),
      isPrimary: input.isPrimary ?? false,
    };
    if (values.isPrimary) {
      await tx
        .update(supplierContacts)
        .set({ isPrimary: false, updatedAt: new Date() })
        .where(
          and(
            eq(supplierContacts.businessId, input.businessId),
            eq(supplierContacts.supplierId, input.supplierId),
          ),
        );
    }
    const [contact] = await tx
      .insert(supplierContacts)
      .values(values)
      .returning();
    await writeAuditLog(
      actor,
      {
        businessId: input.businessId,
        action: "procurement.supplier_contact_created",
        entityType: "supplier_contact",
        entityId: contact.id,
        newValues: { supplierId: supplier.id, fullName: contact.fullName },
      },
      tx,
    );
    return contact;
  });
}

export async function addSupplierAddress(
  actor: AuthenticatedContext,
  input: {
    businessId: string;
    supplierId: string;
    addressType: "registered" | "billing" | "delivery";
    line1: string;
    line2?: string | null;
    city?: string | null;
    region?: string | null;
    postalCode?: string | null;
    country?: string;
    isPrimary?: boolean;
  },
) {
  return db.transaction(async (tx) => {
    await lockBusinessAndAuthorize(tx, actor, input.businessId);
    const [supplier] = await tx
      .select({ id: suppliers.id })
      .from(suppliers)
      .where(
        and(
          eq(suppliers.id, input.supplierId),
          eq(suppliers.businessId, input.businessId),
        ),
      );
    if (!supplier) throw new Error("Not found: supplier not found");
    const values = {
      businessId: input.businessId,
      supplierId: input.supplierId,
      addressType: input.addressType,
      line1: requiredText(input.line1, "address line", 300),
      line2: cleanText(input.line2, "address line 2", 300),
      city: cleanText(input.city, "city", 100),
      region: cleanText(input.region, "region", 100),
      postalCode: cleanText(input.postalCode, "postal code", 32),
      country: requiredText(input.country ?? "Ethiopia", "country", 100),
      isPrimary: input.isPrimary ?? false,
    };
    if (values.isPrimary) {
      await tx
        .update(supplierAddresses)
        .set({ isPrimary: false, updatedAt: new Date() })
        .where(
          and(
            eq(supplierAddresses.businessId, input.businessId),
            eq(supplierAddresses.supplierId, input.supplierId),
            eq(supplierAddresses.addressType, input.addressType),
          ),
        );
    }
    const [address] = await tx
      .insert(supplierAddresses)
      .values(values)
      .returning();
    await writeAuditLog(
      actor,
      {
        businessId: input.businessId,
        action: "procurement.supplier_address_created",
        entityType: "supplier_address",
        entityId: address.id,
        newValues: {
          supplierId: supplier.id,
          addressType: address.addressType,
          city: address.city,
          country: address.country,
        },
      },
      tx,
    );
    return address;
  });
}

export async function addSupplierDocument(
  actor: AuthenticatedContext,
  input: {
    businessId: string;
    supplierId: string;
    documentType: string;
    fileName: string;
    storageKey: string;
    contentType: string;
    fileSizeBytes: number;
    sha256?: string | null;
  },
) {
  const documentType = requiredText(input.documentType, "document type", 100);
  const fileName = requiredText(input.fileName, "file name", 255);
  const expectedPrefix = `${input.businessId}/suppliers/${input.supplierId}/`;
  if (
    !input.storageKey.startsWith(expectedPrefix) ||
    input.storageKey.length > 1024 ||
    input.storageKey.includes("..")
  ) {
    throw new Error("Conflict: document storage key must be inside the supplier's business path");
  }
  if (
    !Number.isSafeInteger(input.fileSizeBytes) ||
    input.fileSizeBytes <= 0 ||
    input.fileSizeBytes > 50 * 1024 * 1024
  ) {
    throw new Error("Conflict: document size must be between 1 byte and 50 MB");
  }
  const contentType = requiredText(input.contentType, "content type", 200);
  const sha256 = cleanText(input.sha256, "SHA-256 checksum", 64);
  if (sha256 && !/^[0-9a-f]{64}$/i.test(sha256)) {
    throw new Error("Conflict: SHA-256 checksum must contain 64 hexadecimal characters");
  }
  return db.transaction(async (tx) => {
    await lockBusinessAndAuthorize(tx, actor, input.businessId);
    const [supplier] = await tx
      .select({ id: suppliers.id })
      .from(suppliers)
      .where(
        and(
          eq(suppliers.id, input.supplierId),
          eq(suppliers.businessId, input.businessId),
        ),
      );
    if (!supplier) throw new Error("Not found: supplier not found");
    const [document] = await tx
      .insert(supplierDocuments)
      .values({
        businessId: input.businessId,
        supplierId: input.supplierId,
        documentType,
        fileName,
        storageKey: input.storageKey,
        contentType,
        fileSizeBytes: input.fileSizeBytes,
        sha256: sha256?.toLowerCase() ?? null,
        uploadedByUserId: actor.userId,
      })
      .returning();
    await writeAuditLog(
      actor,
      {
        businessId: input.businessId,
        action: "procurement.supplier_document_registered",
        entityType: "supplier_document",
        entityId: document.id,
        newValues: {
          supplierId: input.supplierId,
          documentType,
          fileName,
          storageKey: input.storageKey,
          fileSizeBytes: input.fileSizeBytes,
        },
      },
      tx,
    );
    return document;
  });
}

export async function getSupplierDetails(
  actor: AuthenticatedContext,
  businessId: string,
  supplierId: string,
) {
  await requireBusinessPermission(actor, businessId, "procurement.view");
  const [supplier] = await db
    .select()
    .from(suppliers)
    .where(
      and(
        eq(suppliers.id, supplierId),
        eq(suppliers.businessId, businessId),
      ),
    );
  if (!supplier) throw new Error("Not found: supplier not found");
  const [contacts, addresses, documents] = await Promise.all([
    db
      .select()
      .from(supplierContacts)
      .where(
        and(
          eq(supplierContacts.businessId, businessId),
          eq(supplierContacts.supplierId, supplierId),
        ),
      )
      .orderBy(desc(supplierContacts.isPrimary), asc(supplierContacts.fullName)),
    db
      .select()
      .from(supplierAddresses)
      .where(
        and(
          eq(supplierAddresses.businessId, businessId),
          eq(supplierAddresses.supplierId, supplierId),
        ),
      )
      .orderBy(desc(supplierAddresses.isPrimary), asc(supplierAddresses.addressType)),
    db
      .select()
      .from(supplierDocuments)
      .where(
        and(
          eq(supplierDocuments.businessId, businessId),
          eq(supplierDocuments.supplierId, supplierId),
        ),
      )
      .orderBy(desc(supplierDocuments.createdAt)),
  ]);
  return { supplier, contacts, addresses, documents };
}

export async function createPurchaseOrder(
  actor: AuthenticatedContext,
  input: {
    businessId: string;
    supplierId: string | null;
    orderDate: string;
    expectedDate: string | null;
    notes: string | null;
    items: readonly PurchaseOrderItemInput[];
    idempotencyKey: string;
  },
) {
  const idempotencyKey = normalizeIdempotencyKey(input.idempotencyKey);
  const orderDate = validDate(input.orderDate, "order date");
  const expectedDate = input.expectedDate
    ? validDate(input.expectedDate, "expected date")
    : null;
  if (expectedDate && expectedDate < orderDate) {
    throw new Error("Conflict: expected date cannot be before order date");
  }
  const notes = cleanText(input.notes, "notes", 4000);
  const lines = normalizePurchaseOrderLines(input.items);
  const subtotal = sumProcurementAmounts(lines.map((line) => line.subtotal));
  const discountAmount = sumProcurementAmounts(
    lines.map((line) => line.discountAmount),
  );
  const taxAmount = sumProcurementAmounts(lines.map((line) => line.taxAmount));
  const totalAmount = sumProcurementAmounts(lines.map((line) => line.lineTotal));
  const requestHash = hashCanonicalRequest({
    operation: "procurement.purchase_order.create",
    businessId: input.businessId,
    actorUserId: actor.userId,
    supplierId: input.supplierId,
    orderDate,
    expectedDate,
    notes,
    items: JSON.stringify(lines),
  });

  return db.transaction(async (tx) => {
    await lockBusinessAndAuthorize(tx, actor, input.businessId);
    const [existing] = await tx
      .select()
      .from(purchaseOrders)
      .where(
        and(
          eq(purchaseOrders.businessId, input.businessId),
          eq(purchaseOrders.idempotencyKey, idempotencyKey),
        ),
      );
    if (existing) {
      if (
        existing.createdByUserId !== actor.userId ||
        existing.requestHash !== requestHash
      ) {
        throw new Error(
          "Conflict: idempotency key was reused by another actor or with different purchase order data",
        );
      }
      return {
        ...(await getPurchaseOrderDetails(tx, existing.id, input.businessId)),
        idempotent: true,
      };
    }
    if (input.supplierId) {
      const [supplier] = await tx
        .select({ id: suppliers.id, status: suppliers.status })
        .from(suppliers)
        .where(
          and(
            eq(suppliers.id, input.supplierId),
            eq(suppliers.businessId, input.businessId),
          ),
        )
        .for("update");
      if (!supplier) throw new Error("Not found: supplier not found");
      if (supplier.status !== "active") {
        throw new Error("Conflict: purchase orders require an active supplier");
      }
    }
    const founders = await requirePartners(tx, input.businessId);
    await validatePurchaseOrderLineReferences(tx, input.businessId, lines);
    const orderId = randomUUID();
    const orderNumber = `PO-${orderId.slice(0, 8).toUpperCase()}`;
    const [purchaseOrder] = await tx
      .insert(purchaseOrders)
      .values({
        id: orderId,
        businessId: input.businessId,
        supplierId: input.supplierId,
        orderNumber,
        status: "pending_approval",
        orderDate,
        expectedDate,
        currency: "ETB",
        subtotal,
        discountAmount,
        taxAmount,
        totalAmount,
        notes,
        idempotencyKey,
        requestHash,
        createdByUserId: actor.userId,
      })
      .returning();
    await tx.insert(purchaseOrderItems).values(
      lines.map((line) => ({
        businessId: input.businessId,
        purchaseOrderId: purchaseOrder.id,
        lineNumber: line.lineNumber,
        category: line.category,
        inventoryItemId: line.inventoryItemId,
        ledgerAccountId: line.ledgerAccountId,
        description: line.description,
        quantity: line.quantity,
        unit: line.unit,
        unitPrice: line.unitPrice,
        discountAmount: line.discountAmount,
        taxAmount: line.taxAmount,
        lineTotal: line.lineTotal,
      })),
    );
    const approvals = await tx
      .insert(purchaseOrderApprovals)
      .values(
        founders.map((founder) => ({
          businessId: input.businessId,
          purchaseOrderId: purchaseOrder.id,
          founderUserId: founder.userId,
          ownershipSharesSnapshot: founder.ownershipShares,
          decision: "pending" as const,
        })),
      )
      .returning();
    await writeAuditLog(
      actor,
      {
        businessId: input.businessId,
        action: "procurement.purchase_order_created",
        entityType: "purchase_order",
        entityId: purchaseOrder.id,
        newValues: {
          supplierId: purchaseOrder.supplierId,
          orderNumber,
          status: purchaseOrder.status,
          totalAmount,
          itemCount: lines.length,
          founderApprovalUserIds: founders.map((founder) => founder.userId),
        },
        metadata: { requestHash },
      },
      tx,
    );
    return {
      purchaseOrder: publicRecord(purchaseOrder),
      items: await tx
        .select()
        .from(purchaseOrderItems)
        .where(eq(purchaseOrderItems.purchaseOrderId, purchaseOrder.id))
        .orderBy(asc(purchaseOrderItems.lineNumber)),
      approvals,
      idempotent: false,
    };
  });
}

export async function listPurchaseOrders(
  actor: AuthenticatedContext,
  businessId: string,
) {
  await requireBusinessPermission(actor, businessId, "procurement.view");
  const rows = await db
    .select({
      purchaseOrder: purchaseOrders,
      supplierName: suppliers.name,
    })
    .from(purchaseOrders)
    .leftJoin(
      suppliers,
      and(
        eq(suppliers.id, purchaseOrders.supplierId),
        eq(suppliers.businessId, purchaseOrders.businessId),
      ),
    )
    .where(eq(purchaseOrders.businessId, businessId))
    .orderBy(desc(purchaseOrders.orderDate), desc(purchaseOrders.createdAt));
  return rows.map((row) => ({
    ...row,
    purchaseOrder: publicRecord(row.purchaseOrder),
  }));
}

export async function decidePurchaseOrderApproval(
  actor: AuthenticatedContext,
  input: {
    businessId: string;
    purchaseOrderId: string;
    decision: ApprovalDecision;
    comment: string | null;
  },
) {
  const comment = cleanText(input.comment, "approval comment", 2000);
  return db.transaction(async (tx) => {
    await requireBusinessRole(actor, input.businessId, ["partner"], tx);
    const [purchaseOrder] = await tx
      .select()
      .from(purchaseOrders)
      .where(
        and(
          eq(purchaseOrders.id, input.purchaseOrderId),
          eq(purchaseOrders.businessId, input.businessId),
        ),
      )
      .for("update");
    if (!purchaseOrder) throw new Error("Not found: purchase order not found");
    const [approval] = await tx
      .select()
      .from(purchaseOrderApprovals)
      .where(
        and(
          eq(purchaseOrderApprovals.businessId, input.businessId),
          eq(purchaseOrderApprovals.purchaseOrderId, input.purchaseOrderId),
          eq(purchaseOrderApprovals.founderUserId, actor.userId),
        ),
      )
      .for("update");
    if (!approval) {
      throw new Error("Forbidden: founder is not in this purchase order approval snapshot");
    }
    if (approval.decision !== "pending") {
      if (approval.decision === input.decision) {
        return {
          ...(await getPurchaseOrderDetails(tx, purchaseOrder.id, input.businessId)),
          idempotent: true,
        };
      }
      throw new Error("Conflict: purchase order approval has already been decided");
    }
    if (purchaseOrder.status !== "pending_approval") {
      throw new Error("Conflict: purchase order is no longer awaiting approval");
    }
    const [updatedApproval] = await tx
      .update(purchaseOrderApprovals)
      .set({
        decision: input.decision,
        comment,
        decidedAt: new Date(),
      })
      .where(eq(purchaseOrderApprovals.id, approval.id))
      .returning();
    const remaining = await tx
      .select({ decision: purchaseOrderApprovals.decision })
      .from(purchaseOrderApprovals)
      .where(
        and(
          eq(purchaseOrderApprovals.businessId, input.businessId),
          eq(purchaseOrderApprovals.purchaseOrderId, input.purchaseOrderId),
        ),
      );
    const rejected = remaining.some((row) => row.decision === "rejected");
    const approved =
      !rejected &&
      remaining.length === 3 &&
      remaining.every((row) => row.decision === "approved");
    let updatedOrder = purchaseOrder;
    if (rejected || approved) {
      [updatedOrder] = await tx
        .update(purchaseOrders)
        .set({
          status: rejected ? "rejected" : "approved",
          approvedAt: approved ? new Date() : null,
          updatedAt: new Date(),
        })
        .where(eq(purchaseOrders.id, input.purchaseOrderId))
        .returning();
    }
    await writeAuditLog(
      actor,
      {
        businessId: input.businessId,
        action: `procurement.purchase_order_${input.decision}`,
        entityType: "purchase_order",
        entityId: input.purchaseOrderId,
        oldValues: { status: purchaseOrder.status },
        newValues: {
          status: updatedOrder.status,
          approverUserId: actor.userId,
          decision: updatedApproval.decision,
        },
      },
      tx,
    );
    return {
      ...(await getPurchaseOrderDetails(tx, purchaseOrder.id, input.businessId)),
      idempotent: false,
    };
  });
}

export async function getPurchaseOrder(
  actor: AuthenticatedContext,
  businessId: string,
  purchaseOrderId: string,
) {
  await requireBusinessPermission(actor, businessId, "procurement.view");
  return db.transaction((tx) =>
    getPurchaseOrderDetails(tx, purchaseOrderId, businessId),
  );
}

async function getSystemAccount(
  tx: Transaction,
  businessId: string,
  systemKey: string,
  accountType: "asset" | "liability" | "equity" | "income" | "expense",
) {
  const [account] = await tx
    .select({
      id: chartOfAccounts.id,
      accountType: chartOfAccounts.accountType,
      isActive: chartOfAccounts.isActive,
    })
    .from(chartOfAccounts)
    .where(
      and(
        eq(chartOfAccounts.businessId, businessId),
        eq(chartOfAccounts.systemKey, systemKey),
      ),
    )
    .limit(1);
  if (
    !account ||
    !account.isActive ||
    account.accountType !== accountType
  ) {
    throw new Error(
      `Conflict: required active ${accountType} ledger account "${systemKey}" is not configured`,
    );
  }
  return account.id;
}

function subtractQuantity(total: string, ...deductions: readonly string[]) {
  let quantityMilli = parseDecimalToScaledBigInt(total, 3);
  for (const deduction of deductions) {
    quantityMilli -= parseDecimalToScaledBigInt(deduction, 3);
  }
  if (quantityMilli < 0n) {
    throw new Error("Conflict: quantity exceeds the outstanding quantity");
  }
  return formatScaledBigIntToDecimal(quantityMilli, 3);
}

function quantityIsEqual(left: string, right: string) {
  return (
    parseDecimalToScaledBigInt(left, 3) ===
    parseDecimalToScaledBigInt(right, 3)
  );
}

function amountDifference(left: string, right: string) {
  const difference =
    parseDecimalToScaledBigInt(left, 2) -
    parseDecimalToScaledBigInt(right, 2);
  return difference < 0n ? -difference : difference;
}

function positiveAmountDifference(left: string, right: string) {
  const difference =
    parseDecimalToScaledBigInt(left, 2) -
    parseDecimalToScaledBigInt(right, 2);
  return difference > 0n
    ? formatScaledBigIntToDecimal(difference, 2)
    : "0.00";
}

function negativeAmountDifference(left: string, right: string) {
  const difference =
    parseDecimalToScaledBigInt(right, 2) -
    parseDecimalToScaledBigInt(left, 2);
  return difference > 0n
    ? formatScaledBigIntToDecimal(difference, 2)
    : "0.00";
}

export async function createSupplierGoodsReceipt(
  actor: AuthenticatedContext,
  input: {
    businessId: string;
    purchaseOrderId: string;
    receiptDate: string;
    items: readonly { purchaseOrderItemId: string; quantityReceived: string }[];
    idempotencyKey: string;
  },
) {
  const idempotencyKey = normalizeIdempotencyKey(input.idempotencyKey);
  const receiptDate = validDate(input.receiptDate, "receipt date");
  if (input.items.length < 1 || input.items.length > 100) {
    throw new Error("Conflict: a receipt must contain 1 to 100 lines");
  }
  const normalizedItems = input.items.map((item) => ({
    purchaseOrderItemId: item.purchaseOrderItemId,
    quantityReceived: normalizeProcurementQuantity(item.quantityReceived),
  }));
  if (
    new Set(normalizedItems.map((item) => item.purchaseOrderItemId)).size !==
    normalizedItems.length
  ) {
    throw new Error("Conflict: a purchase order item can appear only once per receipt");
  }
  const requestHash = hashCanonicalRequest({
    operation: "procurement.goods_receipt.create",
    businessId: input.businessId,
    actorUserId: actor.userId,
    purchaseOrderId: input.purchaseOrderId,
    receiptDate,
    items: JSON.stringify(normalizedItems),
  });

  return db.transaction(async (tx) => {
    await lockBusinessAndAuthorize(tx, actor, input.businessId);
    await requireBusinessRole(actor, input.businessId, ["partner"], tx);
    const [existing] = await tx
      .select()
      .from(supplierGoodsReceipts)
      .where(
        and(
          eq(supplierGoodsReceipts.businessId, input.businessId),
          eq(supplierGoodsReceipts.idempotencyKey, idempotencyKey),
        ),
      );
    if (existing) {
      if (
        existing.receivedByUserId !== actor.userId ||
        existing.requestHash !== requestHash
      ) {
        throw new Error("Conflict: receipt idempotency key was reused with different data");
      }
      const items = await tx
        .select()
        .from(supplierGoodsReceiptItems)
        .where(
          and(
            eq(supplierGoodsReceiptItems.receiptId, existing.id),
            eq(supplierGoodsReceiptItems.businessId, input.businessId),
          ),
        );
      return {
        receipt: publicRecord(existing),
        items,
        idempotent: true,
      };
    }

    const [purchaseOrder] = await tx
      .select()
      .from(purchaseOrders)
      .where(
        and(
          eq(purchaseOrders.id, input.purchaseOrderId),
          eq(purchaseOrders.businessId, input.businessId),
        ),
      )
      .for("update");
    if (!purchaseOrder) throw new Error("Not found: purchase order not found");
    if (!["approved", "partially_received"].includes(purchaseOrder.status)) {
      throw new Error("Conflict: only approved purchase orders can receive goods");
    }
    const orderItems = await tx
      .select()
      .from(purchaseOrderItems)
      .where(
        and(
          eq(purchaseOrderItems.businessId, input.businessId),
          eq(purchaseOrderItems.purchaseOrderId, input.purchaseOrderId),
          inArray(
            purchaseOrderItems.id,
            normalizedItems.map((item) => item.purchaseOrderItemId),
          ),
        ),
      )
      .for("update");
    if (orderItems.length !== normalizedItems.length) {
      throw new Error("Not found: one or more purchase order items were not found");
    }

    const receiptId = randomUUID();
    const receiptItems: Array<{
      id: string;
      businessId: string;
      receiptId: string;
      purchaseOrderItemId: string;
      inventoryItemId: string | null;
      quantityReceived: string;
      unit: string;
      recognizedAmount: string;
    }> = [];
    for (const requestLine of normalizedItems) {
      const orderItem = orderItems.find(
        (candidate) => candidate.id === requestLine.purchaseOrderItemId,
      );
      if (!orderItem) throw new Error("Not found: purchase order item not found");
      const [received] = await tx
        .select({
          quantity: sql<string>`COALESCE(SUM(${supplierGoodsReceiptItems.quantityReceived}), 0)::text`,
          amount: sql<string>`COALESCE(SUM(${supplierGoodsReceiptItems.recognizedAmount}), 0)::text`,
        })
        .from(supplierGoodsReceiptItems)
        .where(
          and(
            eq(supplierGoodsReceiptItems.businessId, input.businessId),
            eq(supplierGoodsReceiptItems.purchaseOrderItemId, orderItem.id),
          ),
        );
      const receivedQuantity = formatScaledBigIntToDecimal(
        parseDecimalToScaledBigInt(received.quantity, 3),
        3,
      );
      const receivedAmount = normalizeProcurementMoney(received.amount);
      const remainingQuantity = subtractQuantity(
        orderItem.quantity,
        receivedQuantity,
      );
      if (
        parseDecimalToScaledBigInt(requestLine.quantityReceived, 3) >
        parseDecimalToScaledBigInt(remainingQuantity, 3)
      ) {
        throw new Error(
          "Conflict: received quantity cannot exceed the outstanding purchase order quantity",
        );
      }
      const remainingAmount = subtractProcurementAmounts(
        orderItem.lineTotal,
        receivedAmount,
      );
      const isFinalReceipt = quantityIsEqual(
        requestLine.quantityReceived,
        remainingQuantity,
      );
      let recognizedAmount = isFinalReceipt
        ? remainingAmount
        : prorateProcurementAmount(
            orderItem.lineTotal,
            requestLine.quantityReceived,
            orderItem.quantity,
          );
      if (
        parseDecimalToScaledBigInt(recognizedAmount, 2) >
        parseDecimalToScaledBigInt(remainingAmount, 2)
      ) {
        recognizedAmount = remainingAmount;
      }
      receiptItems.push({
        id: randomUUID(),
        businessId: input.businessId,
        receiptId,
        purchaseOrderItemId: orderItem.id,
        inventoryItemId: orderItem.inventoryItemId,
        quantityReceived: requestLine.quantityReceived,
        unit: orderItem.unit,
        recognizedAmount,
      });
    }

    const totalRecognized = sumProcurementAmounts(
      receiptItems.map((item) => item.recognizedAmount),
    );
    const clearingAccountId = await getSystemAccount(
      tx,
      input.businessId,
      "goods_received_not_invoiced",
      "liability",
    );
    const journalLines = receiptItems
      .filter((item) => item.recognizedAmount !== "0.00")
      .map((item) => {
        const orderItem = orderItems.find(
          (candidate) => candidate.id === item.purchaseOrderItemId,
        );
        if (!orderItem) throw new Error("Conflict: purchase order item was removed");
        return {
          accountId: orderItem.ledgerAccountId,
          debitAmount: item.recognizedAmount,
          creditAmount: "0.00",
          description: `Goods received: ${orderItem.description}`,
        };
      });
    if (totalRecognized === "0.00") {
      throw new Error("Conflict: receipt must recognize a positive ETB value");
    }
    journalLines.push({
      accountId: clearingAccountId,
      debitAmount: "0.00",
      creditAmount: totalRecognized,
      description: "Goods received not yet invoiced",
    });
    const journal = await postJournalEntryInTransaction(tx, actor, {
      businessId: input.businessId,
      entryDate: receiptDate,
      description: `Goods received for ${purchaseOrder.orderNumber}`,
      lines: journalLines,
      idempotencyKey: `supplier-receipt:${receiptId}`,
      sourceEvent: { type: "supplier_goods_receipt", id: receiptId },
    });
    const [receipt] = await tx
      .insert(supplierGoodsReceipts)
      .values({
        id: receiptId,
        businessId: input.businessId,
        purchaseOrderId: purchaseOrder.id,
        receiptDate,
        idempotencyKey,
        requestHash,
        journalEntryId: journal.entry.id,
        receivedByUserId: actor.userId,
      })
      .returning();
    await tx.insert(supplierGoodsReceiptItems).values(receiptItems);
    const trackedItems = receiptItems.filter(
      (item) => item.inventoryItemId !== null,
    );
    if (trackedItems.length) {
      await tx.insert(inventoryStockMovements).values(
        trackedItems.map((item) => ({
          businessId: input.businessId,
          inventoryItemId: item.inventoryItemId!,
          sourceType: "supplier_goods_receipt",
          sourceId: item.id,
          quantityDelta: item.quantityReceived,
          unit: item.unit,
          idempotencyKey: `receipt-item:${item.id}`,
          createdByUserId: actor.userId,
        })),
      );
    }
    const orderQuantities = await tx
      .select({
        id: purchaseOrderItems.id,
        orderedQuantity: purchaseOrderItems.quantity,
        receivedQuantity: sql<string>`COALESCE(SUM(${supplierGoodsReceiptItems.quantityReceived}), 0)::text`,
      })
      .from(purchaseOrderItems)
      .leftJoin(
        supplierGoodsReceiptItems,
        and(
          eq(supplierGoodsReceiptItems.purchaseOrderItemId, purchaseOrderItems.id),
          eq(supplierGoodsReceiptItems.businessId, purchaseOrderItems.businessId),
        ),
      )
      .where(
        and(
          eq(purchaseOrderItems.businessId, input.businessId),
          eq(purchaseOrderItems.purchaseOrderId, purchaseOrder.id),
        ),
      )
      .groupBy(purchaseOrderItems.id);
    const fullyReceived = orderQuantities.every((item) =>
      quantityIsEqual(item.orderedQuantity, item.receivedQuantity),
    );
    const anyReceived = orderQuantities.some(
      (item) => parseDecimalToScaledBigInt(item.receivedQuantity, 3) > 0n,
    );
    await tx
      .update(purchaseOrders)
      .set({
        status: fullyReceived
          ? "received"
          : anyReceived
            ? "partially_received"
            : "approved",
        updatedAt: new Date(),
      })
      .where(eq(purchaseOrders.id, purchaseOrder.id));
    await writeAuditLog(
      actor,
      {
        businessId: input.businessId,
        action: "procurement.goods_received",
        entityType: "supplier_goods_receipt",
        entityId: receipt.id,
        newValues: {
          purchaseOrderId: purchaseOrder.id,
          journalEntryId: journal.entry.id,
          itemCount: receiptItems.length,
          totalRecognized,
          inventoryMovementCount: trackedItems.length,
        },
        metadata: { requestHash },
      },
      tx,
    );
    return {
      receipt: publicRecord(receipt),
      items: receiptItems,
      journalEntry: journal.entry,
      idempotent: false,
    };
  });
}

export async function requestPurchaseOrderCancellation(
  actor: AuthenticatedContext,
  input: {
    businessId: string;
    purchaseOrderId: string;
    reason: string;
    idempotencyKey: string;
  },
) {
  const idempotencyKey = normalizeIdempotencyKey(input.idempotencyKey);
  const reason = requiredText(input.reason, "cancellation reason", 4000);
  const requestHash = hashCanonicalRequest({
    operation: "procurement.purchase_order.cancel",
    businessId: input.businessId,
    actorUserId: actor.userId,
    purchaseOrderId: input.purchaseOrderId,
    reason,
  });
  return db.transaction(async (tx) => {
    await lockBusinessAndAuthorize(tx, actor, input.businessId);
    const [existing] = await tx
      .select()
      .from(purchaseOrderCancellations)
      .where(
        and(
          eq(purchaseOrderCancellations.businessId, input.businessId),
          eq(purchaseOrderCancellations.idempotencyKey, idempotencyKey),
        ),
      );
    if (existing) {
      if (
        existing.requestedByUserId !== actor.userId ||
        existing.requestHash !== requestHash
      ) {
        throw new Error("Conflict: cancellation idempotency key was reused with different data");
      }
      const approvals = await tx
        .select()
        .from(purchaseOrderCancellationApprovals)
        .where(eq(purchaseOrderCancellationApprovals.cancellationId, existing.id));
      return { cancellation: publicRecord(existing), approvals, idempotent: true };
    }
    const [purchaseOrder] = await tx
      .select()
      .from(purchaseOrders)
      .where(
        and(
          eq(purchaseOrders.id, input.purchaseOrderId),
          eq(purchaseOrders.businessId, input.businessId),
        ),
      )
      .for("update");
    if (!purchaseOrder) throw new Error("Not found: purchase order not found");
    if (!["approved", "partially_received"].includes(purchaseOrder.status)) {
      throw new Error("Conflict: only active approved purchase orders can be cancelled");
    }
    const founders = await requirePartners(tx, input.businessId);
    const [cancellation] = await tx
      .insert(purchaseOrderCancellations)
      .values({
        businessId: input.businessId,
        purchaseOrderId: purchaseOrder.id,
        status: "pending_approval",
        reason,
        idempotencyKey,
        requestHash,
        requestedByUserId: actor.userId,
      })
      .returning();
    const approvals = await tx
      .insert(purchaseOrderCancellationApprovals)
      .values(
        founders.map((founder) => ({
          businessId: input.businessId,
          cancellationId: cancellation.id,
          founderUserId: founder.userId,
          decision: "pending" as const,
        })),
      )
      .returning();
    await writeAuditLog(
      actor,
      {
        businessId: input.businessId,
        action: "procurement.purchase_order_cancellation_requested",
        entityType: "purchase_order_cancellation",
        entityId: cancellation.id,
        newValues: {
          purchaseOrderId: purchaseOrder.id,
          reason,
          status: cancellation.status,
        },
        metadata: { requestHash },
      },
      tx,
    );
    return { cancellation: publicRecord(cancellation), approvals, idempotent: false };
  });
}

export async function decidePurchaseOrderCancellation(
  actor: AuthenticatedContext,
  input: {
    businessId: string;
    cancellationId: string;
    decision: ApprovalDecision;
    comment: string | null;
  },
) {
  const comment = cleanText(input.comment, "approval comment", 2000);
  return db.transaction(async (tx) => {
    await requireBusinessRole(actor, input.businessId, ["partner"], tx);
    const [cancellation] = await tx
      .select()
      .from(purchaseOrderCancellations)
      .where(
        and(
          eq(purchaseOrderCancellations.id, input.cancellationId),
          eq(purchaseOrderCancellations.businessId, input.businessId),
        ),
      )
      .for("update");
    if (!cancellation) {
      throw new Error("Not found: purchase order cancellation not found");
    }
    const [approval] = await tx
      .select()
      .from(purchaseOrderCancellationApprovals)
      .where(
        and(
          eq(purchaseOrderCancellationApprovals.cancellationId, cancellation.id),
          eq(purchaseOrderCancellationApprovals.businessId, input.businessId),
          eq(purchaseOrderCancellationApprovals.founderUserId, actor.userId),
        ),
      )
      .for("update");
    if (!approval) {
      throw new Error("Forbidden: founder is not in this cancellation approval snapshot");
    }
    if (approval.decision !== "pending") {
      if (approval.decision === input.decision) {
        return { cancellation: publicRecord(cancellation), idempotent: true };
      }
      throw new Error("Conflict: cancellation approval has already been decided");
    }
    if (cancellation.status !== "pending_approval") {
      throw new Error("Conflict: cancellation is no longer awaiting approval");
    }
    await tx
      .update(purchaseOrderCancellationApprovals)
      .set({ decision: input.decision, comment, decidedAt: new Date() })
      .where(eq(purchaseOrderCancellationApprovals.id, approval.id));
    const approvals = await tx
      .select({ decision: purchaseOrderCancellationApprovals.decision })
      .from(purchaseOrderCancellationApprovals)
      .where(
        and(
          eq(purchaseOrderCancellationApprovals.cancellationId, cancellation.id),
          eq(purchaseOrderCancellationApprovals.businessId, input.businessId),
        ),
      );
    const rejected = approvals.some((row) => row.decision === "rejected");
    const approved =
      !rejected &&
      approvals.length === 3 &&
      approvals.every((row) => row.decision === "approved");
    let updated = cancellation;
    if (rejected || approved) {
      [updated] = await tx
        .update(purchaseOrderCancellations)
        .set({
          status: rejected ? "rejected" : "approved",
          approvedAt: approved ? new Date() : null,
        })
        .where(eq(purchaseOrderCancellations.id, cancellation.id))
        .returning();
      if (approved) {
        const [purchaseOrder] = await tx
          .select()
          .from(purchaseOrders)
          .where(
            and(
              eq(purchaseOrders.id, cancellation.purchaseOrderId),
              eq(purchaseOrders.businessId, input.businessId),
            ),
          )
          .for("update");
        if (!purchaseOrder) {
          throw new Error("Conflict: cancellation purchase order no longer exists");
        }
        await tx
          .update(purchaseOrders)
          .set({ status: "cancelled", updatedAt: new Date() })
          .where(eq(purchaseOrders.id, purchaseOrder.id));
      }
    }
    await writeAuditLog(
      actor,
      {
        businessId: input.businessId,
        action: `procurement.purchase_order_cancellation_${input.decision}`,
        entityType: "purchase_order_cancellation",
        entityId: cancellation.id,
        oldValues: { status: cancellation.status },
        newValues: {
          status: updated.status,
          purchaseOrderId: cancellation.purchaseOrderId,
          approverUserId: actor.userId,
        },
      },
      tx,
    );
    return { cancellation: publicRecord(updated), idempotent: false };
  });
}

interface SupplierInvoiceLineInput {
  goodsReceiptItemId: string;
  quantity: string;
  unitPrice: string;
  discountAmount: string;
  taxAmount: string;
}

export async function createSupplierInvoice(
  actor: AuthenticatedContext,
  input: {
    businessId: string;
    supplierId: string;
    purchaseOrderId: string;
    invoiceNumber: string;
    invoiceDate: string;
    dueDate: string | null;
    lines: readonly SupplierInvoiceLineInput[];
    idempotencyKey: string;
  },
) {
  const idempotencyKey = normalizeIdempotencyKey(input.idempotencyKey);
  const invoiceNumber = requiredText(input.invoiceNumber, "invoice number", 200);
  const invoiceDate = validDate(input.invoiceDate, "invoice date");
  const dueDate = input.dueDate
    ? validDate(input.dueDate, "invoice due date")
    : null;
  if (dueDate && dueDate < invoiceDate) {
    throw new Error("Conflict: invoice due date cannot be before its date");
  }
  if (input.lines.length < 1 || input.lines.length > 100) {
    throw new Error("Conflict: an invoice must contain 1 to 100 lines");
  }
  const lines = input.lines.map((line) => {
    if (!uuidPattern.test(line.goodsReceiptItemId)) {
      throw new Error("Conflict: goods receipt item ID is invalid");
    }
    return {
      goodsReceiptItemId: line.goodsReceiptItemId,
      ...calculateProcurementLineAmounts({
        quantity: line.quantity,
        unitPrice: line.unitPrice,
        discountAmount: line.discountAmount,
        taxAmount: line.taxAmount,
      }),
    };
  });
  if (
    new Set(lines.map((line) => line.goodsReceiptItemId)).size !== lines.length
  ) {
    throw new Error("Conflict: a goods receipt item can appear only once per invoice");
  }
  const subtotal = sumProcurementAmounts(lines.map((line) => line.subtotal));
  const discountAmount = sumProcurementAmounts(
    lines.map((line) => line.discountAmount),
  );
  const taxAmount = sumProcurementAmounts(lines.map((line) => line.taxAmount));
  const totalAmount = sumProcurementAmounts(lines.map((line) => line.totalAmount));
  if (totalAmount === "0.00") {
    throw new Error("Conflict: invoice total must be greater than zero");
  }
  const requestHash = hashCanonicalRequest({
    operation: "procurement.supplier_invoice.create",
    businessId: input.businessId,
    actorUserId: actor.userId,
    supplierId: input.supplierId,
    purchaseOrderId: input.purchaseOrderId,
    invoiceNumber,
    invoiceDate,
    dueDate,
    lines: JSON.stringify(lines),
  });

  return db.transaction(async (tx) => {
    await lockBusinessAndAuthorize(tx, actor, input.businessId);
    await requireBusinessRole(actor, input.businessId, ["partner"], tx);
    const [existing] = await tx
      .select()
      .from(supplierInvoices)
      .where(
        and(
          eq(supplierInvoices.businessId, input.businessId),
          eq(supplierInvoices.idempotencyKey, idempotencyKey),
        ),
      );
    if (existing) {
      if (
        existing.createdByUserId !== actor.userId ||
        existing.requestHash !== requestHash
      ) {
        throw new Error("Conflict: invoice idempotency key was reused with different data");
      }
      const items = await tx
        .select()
        .from(supplierInvoiceItems)
        .where(
          and(
            eq(supplierInvoiceItems.invoiceId, existing.id),
            eq(supplierInvoiceItems.businessId, input.businessId),
          ),
        );
      return {
        invoice: publicRecord(existing),
        items,
        idempotent: true,
      };
    }
    const receiptItemIds = lines.map((line) => line.goodsReceiptItemId);
    const receiptRows = await tx
      .select({
        receiptItem: supplierGoodsReceiptItems,
        purchaseOrderItem: purchaseOrderItems,
        receipt: supplierGoodsReceipts,
        purchaseOrder: purchaseOrders,
      })
      .from(supplierGoodsReceiptItems)
      .innerJoin(
        supplierGoodsReceipts,
        and(
          eq(supplierGoodsReceipts.id, supplierGoodsReceiptItems.receiptId),
          eq(supplierGoodsReceipts.businessId, supplierGoodsReceiptItems.businessId),
        ),
      )
      .innerJoin(
        purchaseOrderItems,
        and(
          eq(purchaseOrderItems.id, supplierGoodsReceiptItems.purchaseOrderItemId),
          eq(purchaseOrderItems.businessId, supplierGoodsReceiptItems.businessId),
        ),
      )
      .innerJoin(
        purchaseOrders,
        and(
          eq(purchaseOrders.id, supplierGoodsReceipts.purchaseOrderId),
          eq(purchaseOrders.businessId, supplierGoodsReceipts.businessId),
        ),
      )
      .where(
        and(
          eq(supplierGoodsReceiptItems.businessId, input.businessId),
          inArray(supplierGoodsReceiptItems.id, receiptItemIds),
          eq(supplierGoodsReceipts.purchaseOrderId, input.purchaseOrderId),
          eq(purchaseOrders.supplierId, input.supplierId),
        ),
      )
      .for("update");
    if (receiptRows.length !== lines.length) {
      throw new Error(
        "Not found: one or more receipt lines do not belong to this supplier and purchase order",
      );
    }

    const invoiceItems: Array<{
      businessId: string;
      invoiceId: string;
      goodsReceiptItemId: string;
      quantity: string;
      unit: string;
      unitPrice: string;
      discountAmount: string;
      taxAmount: string;
      lineTotal: string;
      accruedAmount: string;
      ledgerAccountId: string;
    }> = [];
    for (const invoiceLine of lines) {
      const row = receiptRows.find(
        (candidate) =>
          candidate.receiptItem.id === invoiceLine.goodsReceiptItemId,
      );
      if (!row) {
        throw new Error("Not found: goods receipt item not found");
      }
      const [invoiced] = await tx
        .select({
          quantity: sql<string>`COALESCE(SUM(${supplierInvoiceItems.quantity}), 0)::text`,
          accruedAmount: sql<string>`COALESCE(SUM(${supplierInvoiceItems.accruedAmount}), 0)::text`,
        })
        .from(supplierInvoiceItems)
        .where(
          and(
            eq(supplierInvoiceItems.businessId, input.businessId),
            eq(
              supplierInvoiceItems.goodsReceiptItemId,
              invoiceLine.goodsReceiptItemId,
            ),
          ),
        );
      const priorQuantity = formatScaledBigIntToDecimal(
        parseDecimalToScaledBigInt(invoiced.quantity, 3),
        3,
      );
      const priorAccrued = normalizeProcurementMoney(invoiced.accruedAmount);
      const remainingQuantity = subtractQuantity(
        row.receiptItem.quantityReceived,
        priorQuantity,
      );
      if (
        parseDecimalToScaledBigInt(invoiceLine.quantity, 3) >
        parseDecimalToScaledBigInt(remainingQuantity, 3)
      ) {
        throw new Error(
          "Conflict: invoice quantity cannot exceed the uninvoiced received quantity",
        );
      }
      if (invoiceLine.quantity !== row.receiptItem.quantityReceived) {
        const remainingAccrued = subtractProcurementAmounts(
          row.receiptItem.recognizedAmount,
          priorAccrued,
        );
        const accruedAmount = quantityIsEqual(
          invoiceLine.quantity,
          remainingQuantity,
        )
          ? remainingAccrued
          : prorateProcurementAmount(
              row.receiptItem.recognizedAmount,
              invoiceLine.quantity,
              row.receiptItem.quantityReceived,
            );
        if (
          parseDecimalToScaledBigInt(accruedAmount, 2) >
          parseDecimalToScaledBigInt(remainingAccrued, 2)
        ) {
          throw new Error(
            "Conflict: invoice accrued value exceeds remaining received value",
          );
        }
        invoiceItems.push({
          businessId: input.businessId,
          invoiceId: "pending",
          goodsReceiptItemId: invoiceLine.goodsReceiptItemId,
          quantity: invoiceLine.quantity,
          unit: invoiceLine.quantity === row.receiptItem.quantityReceived
            ? row.receiptItem.unit
            : row.receiptItem.unit,
          unitPrice: invoiceLine.unitPrice,
          discountAmount: invoiceLine.discountAmount,
          taxAmount: invoiceLine.taxAmount,
          lineTotal: invoiceLine.totalAmount,
          accruedAmount,
          ledgerAccountId: row.purchaseOrderItem.ledgerAccountId,
        });
      } else {
        const remainingAccrued = subtractProcurementAmounts(
          row.receiptItem.recognizedAmount,
          priorAccrued,
        );
        const accruedAmount = quantityIsEqual(
          invoiceLine.quantity,
          remainingQuantity,
        )
          ? remainingAccrued
          : prorateProcurementAmount(
              row.receiptItem.recognizedAmount,
              invoiceLine.quantity,
              row.receiptItem.quantityReceived,
            );
        invoiceItems.push({
          businessId: input.businessId,
          invoiceId: "pending",
          goodsReceiptItemId: invoiceLine.goodsReceiptItemId,
          quantity: invoiceLine.quantity,
          unit: row.receiptItem.unit,
          unitPrice: invoiceLine.unitPrice,
          discountAmount: invoiceLine.discountAmount,
          taxAmount: invoiceLine.taxAmount,
          lineTotal: invoiceLine.totalAmount,
          accruedAmount,
          ledgerAccountId: row.purchaseOrderItem.ledgerAccountId,
        });
      }
    }

    const grniAccountId = await getSystemAccount(
      tx,
      input.businessId,
      "goods_received_not_invoiced",
      "liability",
    );
    const payableAccountId = await getSystemAccount(
      tx,
      input.businessId,
      "accounts_payable",
      "liability",
    );
    const journalLines: Array<{
      accountId: string;
      debitAmount: string;
      creditAmount: string;
      description: string;
    }> = [];
    for (const item of invoiceItems) {
      if (item.accruedAmount !== "0.00") {
        journalLines.push({
          accountId: grniAccountId,
          debitAmount: item.accruedAmount,
          creditAmount: "0.00",
          description: "Clear goods received not yet invoiced",
        });
      }
      const lineTotal = lines.find(
        (line) => line.goodsReceiptItemId === item.goodsReceiptItemId,
      )?.totalAmount;
      if (!lineTotal) {
        throw new Error("Conflict: supplier invoice line total is missing");
      }
      const higherCost = positiveAmountDifference(
        lineTotal,
        item.accruedAmount,
      );
      const lowerCost = negativeAmountDifference(
        lineTotal,
        item.accruedAmount,
      );
      if (higherCost !== "0.00") {
        journalLines.push({
          accountId: item.ledgerAccountId,
          debitAmount: higherCost,
          creditAmount: "0.00",
          description: "Supplier invoice price adjustment",
        });
      }
      if (lowerCost !== "0.00") {
        journalLines.push({
          accountId: item.ledgerAccountId,
          debitAmount: "0.00",
          creditAmount: lowerCost,
          description: "Supplier invoice price adjustment",
        });
      }
    }
    journalLines.push({
      accountId: payableAccountId,
      debitAmount: "0.00",
      creditAmount: totalAmount,
      description: `Accounts payable: ${invoiceNumber}`,
    });
    const invoiceId = randomUUID();
    const journal = await postJournalEntryInTransaction(tx, actor, {
      businessId: input.businessId,
      entryDate: invoiceDate,
      description: `Supplier invoice ${invoiceNumber}`,
      lines: journalLines,
      idempotencyKey: `supplier-invoice:${invoiceId}`,
      sourceEvent: { type: "supplier_invoice", id: invoiceId },
    });
    const [invoice] = await tx
      .insert(supplierInvoices)
      .values({
        id: invoiceId,
        businessId: input.businessId,
        supplierId: input.supplierId,
        purchaseOrderId: input.purchaseOrderId,
        invoiceNumber,
        invoiceDate,
        dueDate,
        currency: "ETB",
        subtotal,
        discountAmount,
        taxAmount,
        totalAmount,
        status: "open",
        idempotencyKey,
        requestHash,
        journalEntryId: journal.entry.id,
        createdByUserId: actor.userId,
      })
      .returning();
    const completedInvoiceItems = invoiceItems.map((item) => ({
      ...item,
      invoiceId: invoice.id,
    }));
    await tx.insert(supplierInvoiceItems).values(completedInvoiceItems);
    await writeAuditLog(
      actor,
      {
        businessId: input.businessId,
        action: "procurement.supplier_invoice_posted",
        entityType: "supplier_invoice",
        entityId: invoice.id,
        newValues: {
          supplierId: invoice.supplierId,
          purchaseOrderId: invoice.purchaseOrderId,
          invoiceNumber,
          totalAmount,
          journalEntryId: journal.entry.id,
          lineCount: invoiceItems.length,
        },
        metadata: { requestHash },
      },
      tx,
    );
    return {
      invoice: publicRecord(invoice),
      items: completedInvoiceItems,
      journalEntry: journal.entry,
      idempotent: false,
    };
  });
}

async function getInvoicePaidAmount(tx: Transaction, invoiceId: string) {
  const [result] = await tx
    .select({
      amount: sql<string>`COALESCE(SUM(${supplierPaymentAllocations.amount}), 0)::text`,
    })
    .from(supplierPaymentAllocations)
    .innerJoin(
      supplierPayments,
      and(
        eq(supplierPayments.id, supplierPaymentAllocations.paymentId),
        eq(supplierPayments.businessId, supplierPaymentAllocations.businessId),
      ),
    )
    .where(
      and(
        eq(supplierPaymentAllocations.invoiceId, invoiceId),
        eq(supplierPayments.status, "completed"),
      ),
    );
  return normalizeProcurementMoney(result.amount);
}

async function updateInvoicePaymentStatus(
  tx: Transaction,
  businessId: string,
  invoiceId: string,
) {
  const [invoice] = await tx
    .select()
    .from(supplierInvoices)
    .where(
      and(
        eq(supplierInvoices.id, invoiceId),
        eq(supplierInvoices.businessId, businessId),
      ),
    )
    .for("update");
  if (!invoice) throw new Error("Conflict: supplier invoice no longer exists");
  const paid = await getInvoicePaidAmount(tx, invoice.id);
  const outstanding = subtractProcurementAmounts(invoice.totalAmount, paid);
  const status =
    outstanding === invoice.totalAmount
      ? "open"
      : outstanding === "0.00"
        ? "paid"
        : "partially_paid";
  await tx
    .update(supplierInvoices)
    .set({ status })
    .where(eq(supplierInvoices.id, invoice.id));
}

export async function createSupplierPayment(
  actor: AuthenticatedContext,
  input: {
    businessId: string;
    supplierId: string;
    financialAccountId: string;
    paymentDate: string;
    paymentMethod: "cash" | "bank_transfer" | "mobile_money" | "other";
    amount: string;
    externalReference: string | null;
    notes: string | null;
    allocations: readonly { invoiceId: string; amount: string }[];
    idempotencyKey: string;
  },
) {
  const idempotencyKey = normalizeIdempotencyKey(input.idempotencyKey);
  const paymentDate = validDate(input.paymentDate, "payment date");
  const amount = normalizeProcurementMoney(input.amount);
  if (parseDecimalToScaledBigInt(amount, 2) <= 0n) {
    throw new Error("Conflict: supplier payment amount must be greater than zero");
  }
  const externalReference = cleanText(input.externalReference, "reference", 500);
  const notes = cleanText(input.notes, "notes", 4000);
  if (input.allocations.length < 1 || input.allocations.length > 100) {
    throw new Error("Conflict: payment must allocate to 1 to 100 invoices");
  }
  const allocations = input.allocations.map((allocation) => {
    if (!uuidPattern.test(allocation.invoiceId)) {
      throw new Error("Conflict: invoice ID is invalid");
    }
    const allocationAmount = normalizeProcurementMoney(allocation.amount);
    if (parseDecimalToScaledBigInt(allocationAmount, 2) <= 0n) {
      throw new Error("Conflict: allocation amount must be greater than zero");
    }
    return { invoiceId: allocation.invoiceId, amount: allocationAmount };
  });
  if (
    new Set(allocations.map((allocation) => allocation.invoiceId)).size !==
    allocations.length
  ) {
    throw new Error("Conflict: an invoice can appear only once per payment");
  }
  if (sumProcurementAmounts(allocations.map((item) => item.amount)) !== amount) {
    throw new Error("Conflict: payment allocations must equal the payment amount");
  }
  const requestHash = hashCanonicalRequest({
    operation: "procurement.supplier_payment.create",
    businessId: input.businessId,
    actorUserId: actor.userId,
    supplierId: input.supplierId,
    financialAccountId: input.financialAccountId,
    paymentDate,
    paymentMethod: input.paymentMethod,
    amount,
    externalReference,
    notes,
    allocations: JSON.stringify(allocations),
  });

  return db.transaction(async (tx) => {
    await lockBusinessAndAuthorize(tx, actor, input.businessId);
    await requireBusinessRole(actor, input.businessId, ["partner"], tx);
    const [existing] = await tx
      .select()
      .from(supplierPayments)
      .where(
        and(
          eq(supplierPayments.businessId, input.businessId),
          eq(supplierPayments.idempotencyKey, idempotencyKey),
        ),
      );
    if (existing) {
      if (
        existing.createdByUserId !== actor.userId ||
        existing.requestHash !== requestHash
      ) {
        throw new Error("Conflict: payment idempotency key was reused with different data");
      }
      const existingAllocations = await tx
        .select()
        .from(supplierPaymentAllocations)
        .where(eq(supplierPaymentAllocations.paymentId, existing.id));
      return {
        payment: publicRecord(existing),
        allocations: existingAllocations,
        idempotent: true,
      };
    }
    const [supplier] = await tx
      .select({ id: suppliers.id, status: suppliers.status })
      .from(suppliers)
      .where(
        and(
          eq(suppliers.id, input.supplierId),
          eq(suppliers.businessId, input.businessId),
        ),
      )
      .for("update");
    if (!supplier) throw new Error("Not found: supplier not found");
    const invoices = await tx
      .select()
      .from(supplierInvoices)
      .where(
        and(
          eq(supplierInvoices.businessId, input.businessId),
          eq(supplierInvoices.supplierId, input.supplierId),
          inArray(
            supplierInvoices.id,
            allocations.map((item) => item.invoiceId),
          ),
        ),
      )
      .orderBy(asc(supplierInvoices.id))
      .for("update");
    if (invoices.length !== allocations.length) {
      throw new Error(
        "Not found: one or more invoices do not belong to this supplier and business",
      );
    }
    for (const allocation of allocations) {
      const invoice = invoices.find((candidate) => candidate.id === allocation.invoiceId);
      if (!invoice) throw new Error("Not found: supplier invoice not found");
      const paid = await getInvoicePaidAmount(tx, invoice.id);
      const outstanding = subtractProcurementAmounts(invoice.totalAmount, paid);
      if (
        parseDecimalToScaledBigInt(allocation.amount, 2) >
        parseDecimalToScaledBigInt(outstanding, 2)
      ) {
        throw new Error("Conflict: payment allocation exceeds the invoice outstanding balance");
      }
    }
    const [financialAccount] = await tx
      .select({
        id: financialAccounts.id,
        ledgerAccountId: financialAccounts.ledgerAccountId,
        isActive: financialAccounts.isActive,
        currency: financialAccounts.currency,
      })
      .from(financialAccounts)
      .where(
        and(
          eq(financialAccounts.id, input.financialAccountId),
          eq(financialAccounts.businessId, input.businessId),
        ),
      )
      .for("update");
    if (
      !financialAccount ||
      !financialAccount.isActive ||
      financialAccount.currency !== "ETB" ||
      !financialAccount.ledgerAccountId
    ) {
      throw new Error(
        "Conflict: an active ETB financial account mapped to the ledger is required",
      );
    }
    const [cashAccount] = await tx
      .select({ id: chartOfAccounts.id, accountType: chartOfAccounts.accountType })
      .from(chartOfAccounts)
      .where(
        and(
          eq(chartOfAccounts.id, financialAccount.ledgerAccountId),
          eq(chartOfAccounts.businessId, input.businessId),
          eq(chartOfAccounts.isActive, true),
        ),
      );
    if (!cashAccount || cashAccount.accountType !== "asset") {
      throw new Error("Conflict: financial account ledger mapping must be an active asset account");
    }
    const payableAccountId = await getSystemAccount(
      tx,
      input.businessId,
      "accounts_payable",
      "liability",
    );
    const paymentId = randomUUID();
    const journalLines = allocations.map((allocation) => ({
      accountId: payableAccountId,
      debitAmount: allocation.amount,
      creditAmount: "0.00",
      description: `Supplier invoice settlement ${allocation.invoiceId}`,
    }));
    journalLines.push({
      accountId: cashAccount.id,
      debitAmount: "0.00",
      creditAmount: amount,
      description: "Supplier payment",
      financialAccountId: financialAccount.id,
    } as (typeof journalLines)[number]);
    const journal = await postJournalEntryInTransaction(tx, actor, {
      businessId: input.businessId,
      entryDate: paymentDate,
      description: `Supplier payment ${supplier.id}`,
      lines: journalLines,
      idempotencyKey: `supplier-payment:${paymentId}`,
      sourceEvent: { type: "supplier_payment", id: paymentId },
    });
    const [payment] = await tx
      .insert(supplierPayments)
      .values({
        id: paymentId,
        businessId: input.businessId,
        supplierId: supplier.id,
        financialAccountId: financialAccount.id,
        paymentDate,
        paymentMethod: input.paymentMethod,
        amount,
        status: "completed",
        externalReference,
        notes,
        idempotencyKey,
        requestHash,
        journalEntryId: journal.entry.id,
        createdByUserId: actor.userId,
      })
      .returning();
    const insertedAllocations = await tx
      .insert(supplierPaymentAllocations)
      .values(
        allocations.map((allocation) => ({
          businessId: input.businessId,
          paymentId: payment.id,
          invoiceId: allocation.invoiceId,
          amount: allocation.amount,
        })),
      )
      .returning();
    for (const invoice of invoices) {
      await updateInvoicePaymentStatus(tx, input.businessId, invoice.id);
    }
    await writeAuditLog(
      actor,
      {
        businessId: input.businessId,
        action: "procurement.supplier_payment_posted",
        entityType: "supplier_payment",
        entityId: payment.id,
        newValues: {
          supplierId: payment.supplierId,
          amount,
          paymentDate,
          paymentMethod: payment.paymentMethod,
          financialAccountId: payment.financialAccountId,
          journalEntryId: journal.entry.id,
          allocations: allocations.map((item) => ({
            invoiceId: item.invoiceId,
            amount: item.amount,
          })),
        },
        metadata: { requestHash },
      },
      tx,
    );
    return {
      payment: publicRecord(payment),
      allocations: insertedAllocations,
      journalEntry: journal.entry,
      idempotent: false,
    };
  });
}

export async function reverseSupplierPayment(
  actor: AuthenticatedContext,
  input: {
    businessId: string;
    paymentId: string;
    reason: string;
    idempotencyKey: string;
  },
) {
  const idempotencyKey = normalizeIdempotencyKey(input.idempotencyKey);
  const reason = requiredText(input.reason, "reversal reason", 4000);
  const requestHash = hashCanonicalRequest({
    operation: "procurement.supplier_payment.reverse",
    businessId: input.businessId,
    actorUserId: actor.userId,
    paymentId: input.paymentId,
    reason,
  });
  return db.transaction(async (tx) => {
    await lockBusinessAndAuthorize(tx, actor, input.businessId);
    await requireBusinessRole(actor, input.businessId, ["partner"], tx);
    const [existing] = await tx
      .select()
      .from(supplierPaymentReversals)
      .where(
        and(
          eq(supplierPaymentReversals.businessId, input.businessId),
          eq(supplierPaymentReversals.idempotencyKey, idempotencyKey),
        ),
      );
    if (existing) {
      if (
        existing.reversedByUserId !== actor.userId ||
        existing.requestHash !== requestHash
      ) {
        throw new Error("Conflict: reversal idempotency key was reused with different data");
      }
      return { reversal: publicRecord(existing), idempotent: true };
    }
    const [payment] = await tx
      .select()
      .from(supplierPayments)
      .where(
        and(
          eq(supplierPayments.id, input.paymentId),
          eq(supplierPayments.businessId, input.businessId),
        ),
      )
      .for("update");
    if (!payment) throw new Error("Not found: supplier payment not found");
    if (payment.status !== "completed") {
      throw new Error("Conflict: only completed supplier payments can be reversed");
    }
    const [prior] = await tx
      .select({ id: supplierPaymentReversals.id })
      .from(supplierPaymentReversals)
      .where(
        and(
          eq(supplierPaymentReversals.businessId, input.businessId),
          eq(supplierPaymentReversals.paymentId, payment.id),
        ),
      );
    if (prior) {
      throw new Error("Conflict: supplier payment has already been reversed");
    }
    const reversal = await reverseJournalEntryInTransaction(tx, actor, {
      businessId: input.businessId,
      journalEntryId: payment.journalEntryId,
      reason,
      idempotencyKey: `supplier-payment-reversal:${idempotencyKey}`,
      allowSystemSource: true,
    });
    const [reversalRow] = await tx
      .insert(supplierPaymentReversals)
      .values({
        businessId: input.businessId,
        paymentId: payment.id,
        reversalJournalEntryId: reversal.entry.id,
        reason,
        idempotencyKey,
        requestHash,
        reversedByUserId: actor.userId,
      })
      .returning();
    await tx
      .update(supplierPayments)
      .set({ status: "reversed" })
      .where(eq(supplierPayments.id, payment.id));
    const paymentAllocations = await tx
      .select({ invoiceId: supplierPaymentAllocations.invoiceId })
      .from(supplierPaymentAllocations)
      .where(
        and(
          eq(supplierPaymentAllocations.paymentId, payment.id),
          eq(supplierPaymentAllocations.businessId, input.businessId),
        ),
      );
    for (const allocation of paymentAllocations) {
      await updateInvoicePaymentStatus(tx, input.businessId, allocation.invoiceId);
    }
    await writeAuditLog(
      actor,
      {
        businessId: input.businessId,
        action: "procurement.supplier_payment_reversed",
        entityType: "supplier_payment_reversal",
        entityId: reversalRow.id,
        oldValues: { paymentId: payment.id, status: payment.status },
        newValues: {
          reversalJournalEntryId: reversal.entry.id,
          reason,
          amount: payment.amount,
        },
        metadata: { requestHash },
      },
      tx,
    );
    return {
      reversal: publicRecord(reversalRow),
      journalEntry: reversal.entry,
      idempotent: false,
    };
  });
}

export async function listSupplierInvoices(
  actor: AuthenticatedContext,
  businessId: string,
  supplierId?: string,
) {
  await requireBusinessPermission(actor, businessId, "procurement.view");
  const rows = await db
    .select()
    .from(supplierInvoices)
    .where(
      supplierId
        ? and(
            eq(supplierInvoices.businessId, businessId),
            eq(supplierInvoices.supplierId, supplierId),
          )
        : eq(supplierInvoices.businessId, businessId),
    )
    .orderBy(desc(supplierInvoices.invoiceDate), desc(supplierInvoices.createdAt));
  return rows.map(publicRecord);
}

export async function listSupplierPayments(
  actor: AuthenticatedContext,
  businessId: string,
  supplierId?: string,
) {
  await requireBusinessPermission(actor, businessId, "procurement.view");
  const rows = await db
    .select()
    .from(supplierPayments)
    .where(
      supplierId
        ? and(
            eq(supplierPayments.businessId, businessId),
            eq(supplierPayments.supplierId, supplierId),
          )
        : eq(supplierPayments.businessId, businessId),
    )
    .orderBy(desc(supplierPayments.paymentDate), desc(supplierPayments.createdAt));
  return rows.map(publicRecord);
}

export async function getSupplierOutstandingBalance(
  actor: AuthenticatedContext,
  businessId: string,
  supplierId: string,
) {
  await requireBusinessPermission(actor, businessId, "procurement.view");
  const [supplier] = await db
    .select({ id: suppliers.id })
    .from(suppliers)
    .where(
      and(
        eq(suppliers.id, supplierId),
        eq(suppliers.businessId, businessId),
      ),
    );
  if (!supplier) throw new Error("Not found: supplier not found");
  const rows = await db
    .select({
      totalAmount: supplierInvoices.totalAmount,
      paidAmount: sql<string>`COALESCE(SUM(${supplierPaymentAllocations.amount}) FILTER (WHERE ${supplierPayments.status} = 'completed'), 0)::text`,
    })
    .from(supplierInvoices)
    .leftJoin(
      supplierPaymentAllocations,
      and(
        eq(supplierPaymentAllocations.invoiceId, supplierInvoices.id),
        eq(supplierPaymentAllocations.businessId, supplierInvoices.businessId),
      ),
    )
    .leftJoin(
      supplierPayments,
      and(
        eq(supplierPayments.id, supplierPaymentAllocations.paymentId),
        eq(supplierPayments.businessId, supplierPaymentAllocations.businessId),
      ),
    )
    .where(
      and(
        eq(supplierInvoices.businessId, businessId),
        eq(supplierInvoices.supplierId, supplierId),
      ),
    )
    .groupBy(supplierInvoices.id);
  const outstanding = rows.map((row) =>
    subtractProcurementAmounts(row.totalAmount, row.paidAmount),
  );
  return {
    supplierId,
    currency: "ETB" as const,
    outstandingAmount: sumProcurementAmounts(outstanding),
    invoiceCount: rows.length,
  };
}

export async function getSupplierTransactionHistory(
  actor: AuthenticatedContext,
  businessId: string,
  supplierId: string,
) {
  await requireBusinessPermission(actor, businessId, "procurement.view");
  const [supplier] = await db
    .select()
    .from(suppliers)
    .where(
      and(
        eq(suppliers.id, supplierId),
        eq(suppliers.businessId, businessId),
      ),
    );
  if (!supplier) throw new Error("Not found: supplier not found");
  const [purchaseOrderRows, receiptRows, invoiceRows, paymentRows] =
    await Promise.all([
      db
        .select()
        .from(purchaseOrders)
        .where(
          and(
            eq(purchaseOrders.businessId, businessId),
            eq(purchaseOrders.supplierId, supplierId),
          ),
        )
        .orderBy(desc(purchaseOrders.orderDate)),
      db
        .select({
          receipt: supplierGoodsReceipts,
          orderNumber: purchaseOrders.orderNumber,
        })
        .from(supplierGoodsReceipts)
        .innerJoin(
          purchaseOrders,
          and(
            eq(purchaseOrders.id, supplierGoodsReceipts.purchaseOrderId),
            eq(purchaseOrders.businessId, supplierGoodsReceipts.businessId),
          ),
        )
        .where(
          and(
            eq(supplierGoodsReceipts.businessId, businessId),
            eq(purchaseOrders.supplierId, supplierId),
          ),
        )
        .orderBy(desc(supplierGoodsReceipts.receiptDate)),
      listSupplierInvoices(actor, businessId, supplierId),
      listSupplierPayments(actor, businessId, supplierId),
    ]);
  return {
    supplier,
    purchaseOrders: purchaseOrderRows.map(publicRecord),
    goodsReceipts: receiptRows.map((row) => ({
      receipt: publicRecord(row.receipt),
      orderNumber: row.orderNumber,
    })),
    invoices: invoiceRows,
    payments: paymentRows,
  };
}
