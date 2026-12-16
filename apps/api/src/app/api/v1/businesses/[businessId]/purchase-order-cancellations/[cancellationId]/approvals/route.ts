import { z } from "zod";
import { requireAuthenticatedActor } from "@/lib/auth/supabase-request";
import { parseJsonBody, safely } from "@/lib/api/route-utils";
import { decidePurchaseOrderCancellation } from "@/lib/procurement/procurement";
import { uuidSchema } from "@/lib/procurement/route-utils";

const decisionSchema = z
  .object({
    decision: z.enum(["approved", "rejected"]),
    comment: z.string().trim().max(2000).nullable().optional(),
  })
  .strict();

interface RouteContext {
  params: Promise<{ businessId: string; cancellationId: string }>;
}

export async function POST(request: Request, context: RouteContext) {
  return safely(async () => {
    const actor = await requireAuthenticatedActor(request);
    const { businessId: rawBusinessId, cancellationId: rawCancellationId } =
      await context.params;
    const businessId = uuidSchema.parse(rawBusinessId);
    const cancellationId = uuidSchema.parse(rawCancellationId);
    const body = decisionSchema.parse(await parseJsonBody(request));
    const result = await decidePurchaseOrderCancellation(actor, {
      businessId,
      cancellationId,
      decision: body.decision,
      comment: body.comment ?? null,
    });
    return Response.json(result);
  });
}
