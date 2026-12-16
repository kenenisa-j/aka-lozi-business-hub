import { z } from "zod";
import { requireAuthenticatedActor } from "@/lib/auth/supabase-request";
import { parseJsonBody, safely } from "@/lib/api/route-utils";
import {
  createPurchaseOrder,
  listPurchaseOrders,
} from "@/lib/procurement/procurement";
import {
  decimalSchema,
  idempotencyKey,
  moneySchema,
  uuidSchema,
} from "@/lib/procurement/route-utils";

const itemSchema = z
  .object({
    category: z.enum([
      "peanuts",
      "packaging_materials",
      "jars_and_lids",
      "labels",
      "other_raw_materials",
      "production_equipment",
      "maintenance_materials",
      "other_business_supplies",
    ]),
    inventoryItemId: uuidSchema.nullable().optional(),
    ledgerAccountId: uuidSchema,
    description: z.string().trim().min(1).max(500),
    quantity: decimalSchema,
    unit: z.string().trim().min(1).max(32),
    unitPrice: moneySchema,
    discountAmount: moneySchema.optional().default("0.00"),
    taxAmount: moneySchema.optional().default("0.00"),
  })
  .strict();

const purchaseOrderSchema = z
  .object({
    supplierId: uuidSchema,
    orderDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
    expectedDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullable().optional(),
    notes: z.string().trim().max(4000).nullable().optional(),
    items: z.array(itemSchema).min(1).max(100),
  })
  .strict();

interface RouteContext {
  params: Promise<{ businessId: string }>;
}

export async function GET(request: Request, context: RouteContext) {
  return safely(async () => {
    const actor = await requireAuthenticatedActor(request);
    const { businessId: rawBusinessId } = await context.params;
    const businessId = uuidSchema.parse(rawBusinessId);
    const purchaseOrders = await listPurchaseOrders(actor, businessId);
    return Response.json({ purchaseOrders });
  });
}

export async function POST(request: Request, context: RouteContext) {
  return safely(async () => {
    const actor = await requireAuthenticatedActor(request);
    const { businessId: rawBusinessId } = await context.params;
    const businessId = uuidSchema.parse(rawBusinessId);
    const body = purchaseOrderSchema.parse(await parseJsonBody(request));
    const result = await createPurchaseOrder(actor, {
      businessId,
      supplierId: body.supplierId,
      orderDate: body.orderDate,
      expectedDate: body.expectedDate ?? null,
      notes: body.notes ?? null,
      items: body.items.map((item) => ({
        ...item,
        inventoryItemId: item.inventoryItemId ?? null,
      })),
      idempotencyKey: idempotencyKey(request),
    });
    return Response.json(result, { status: result.idempotent ? 200 : 201 });
  });
}
