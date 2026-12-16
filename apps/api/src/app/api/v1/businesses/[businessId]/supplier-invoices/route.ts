import { z } from "zod";
import { requireAuthenticatedActor } from "@/lib/auth/supabase-request";
import { parseJsonBody, safely } from "@/lib/api/route-utils";
import {
  createSupplierInvoice,
  listSupplierInvoices,
} from "@/lib/procurement/procurement";
import {
  decimalSchema,
  idempotencyKey,
  moneySchema,
  uuidSchema,
} from "@/lib/procurement/route-utils";

const invoiceSchema = z
  .object({
    supplierId: uuidSchema,
    purchaseOrderId: uuidSchema,
    invoiceNumber: z.string().trim().min(1).max(200),
    invoiceDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
    dueDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullable().optional(),
    lines: z
      .array(
        z
          .object({
            goodsReceiptItemId: uuidSchema,
            quantity: decimalSchema,
            unitPrice: moneySchema,
            discountAmount: moneySchema.optional().default("0.00"),
            taxAmount: moneySchema.optional().default("0.00"),
          })
          .strict(),
      )
      .min(1)
      .max(100),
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
    const supplierIdRaw = new URL(request.url).searchParams.get("supplierId");
    const supplierId = supplierIdRaw
      ? uuidSchema.parse(supplierIdRaw)
      : undefined;
    const invoices = await listSupplierInvoices(actor, businessId, supplierId);
    return Response.json({ invoices });
  });
}

export async function POST(request: Request, context: RouteContext) {
  return safely(async () => {
    const actor = await requireAuthenticatedActor(request);
    const { businessId: rawBusinessId } = await context.params;
    const businessId = uuidSchema.parse(rawBusinessId);
    const body = invoiceSchema.parse(await parseJsonBody(request));
    const result = await createSupplierInvoice(actor, {
      businessId,
      supplierId: body.supplierId,
      purchaseOrderId: body.purchaseOrderId,
      invoiceNumber: body.invoiceNumber,
      invoiceDate: body.invoiceDate,
      dueDate: body.dueDate ?? null,
      lines: body.lines,
      idempotencyKey: idempotencyKey(request),
    });
    return Response.json(result, { status: result.idempotent ? 200 : 201 });
  });
}
