import { z } from "zod";
import { requireAuthenticatedActor } from "@/lib/auth/supabase-request";
import { parseJsonBody, safely } from "@/lib/api/route-utils";
import { createSupplierGoodsReceipt } from "@/lib/procurement/procurement";
import {
  decimalSchema,
  idempotencyKey,
  uuidSchema,
} from "@/lib/procurement/route-utils";

const receiptSchema = z
  .object({
    receiptDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
    items: z
      .array(
        z
          .object({
            purchaseOrderItemId: uuidSchema,
            quantityReceived: decimalSchema,
          })
          .strict(),
      )
      .min(1)
      .max(100),
  })
  .strict();

interface RouteContext {
  params: Promise<{ businessId: string; purchaseOrderId: string }>;
}

export async function POST(request: Request, context: RouteContext) {
  return safely(async () => {
    const actor = await requireAuthenticatedActor(request);
    const { businessId: rawBusinessId, purchaseOrderId: rawPurchaseOrderId } =
      await context.params;
    const businessId = uuidSchema.parse(rawBusinessId);
    const purchaseOrderId = uuidSchema.parse(rawPurchaseOrderId);
    const body = receiptSchema.parse(await parseJsonBody(request));
    const result = await createSupplierGoodsReceipt(actor, {
      businessId,
      purchaseOrderId,
      receiptDate: body.receiptDate,
      items: body.items,
      idempotencyKey: idempotencyKey(request),
    });
    return Response.json(result, { status: result.idempotent ? 200 : 201 });
  });
}
