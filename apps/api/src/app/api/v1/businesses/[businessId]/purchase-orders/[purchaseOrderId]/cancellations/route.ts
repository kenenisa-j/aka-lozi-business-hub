import { z } from "zod";
import { requireAuthenticatedActor } from "@/lib/auth/supabase-request";
import { parseJsonBody, safely } from "@/lib/api/route-utils";
import { requestPurchaseOrderCancellation } from "@/lib/procurement/procurement";
import {
  idempotencyKey,
  uuidSchema,
} from "@/lib/procurement/route-utils";

const cancellationSchema = z
  .object({ reason: z.string().trim().min(1).max(4000) })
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
    const body = cancellationSchema.parse(await parseJsonBody(request));
    const result = await requestPurchaseOrderCancellation(actor, {
      businessId,
      purchaseOrderId,
      reason: body.reason,
      idempotencyKey: idempotencyKey(request),
    });
    return Response.json(result, { status: result.idempotent ? 200 : 201 });
  });
}
