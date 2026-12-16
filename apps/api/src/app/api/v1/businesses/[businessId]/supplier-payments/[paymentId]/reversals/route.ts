import { z } from "zod";
import { requireAuthenticatedActor } from "@/lib/auth/supabase-request";
import { parseJsonBody, safely } from "@/lib/api/route-utils";
import { reverseSupplierPayment } from "@/lib/procurement/procurement";
import { idempotencyKey, uuidSchema } from "@/lib/procurement/route-utils";

const reversalSchema = z
  .object({ reason: z.string().trim().min(1).max(4000) })
  .strict();

interface RouteContext {
  params: Promise<{ businessId: string; paymentId: string }>;
}

export async function POST(request: Request, context: RouteContext) {
  return safely(async () => {
    const actor = await requireAuthenticatedActor(request);
    const { businessId: rawBusinessId, paymentId: rawPaymentId } =
      await context.params;
    const businessId = uuidSchema.parse(rawBusinessId);
    const paymentId = uuidSchema.parse(rawPaymentId);
    const body = reversalSchema.parse(await parseJsonBody(request));
    const result = await reverseSupplierPayment(actor, {
      businessId,
      paymentId,
      reason: body.reason,
      idempotencyKey: idempotencyKey(request),
    });
    return Response.json(result, { status: result.idempotent ? 200 : 201 });
  });
}
