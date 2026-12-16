import { z } from "zod";
import { requireAuthenticatedActor } from "@/lib/auth/supabase-request";
import { parseJsonBody, safely } from "@/lib/api/route-utils";
import { decidePurchaseOrderApproval } from "@/lib/procurement/procurement";
import { uuidSchema } from "@/lib/procurement/route-utils";

const decisionSchema = z
  .object({
    decision: z.enum(["approved", "rejected"]),
    comment: z.string().trim().max(2000).nullable().optional(),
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
    const body = decisionSchema.parse(await parseJsonBody(request));
    const result = await decidePurchaseOrderApproval(actor, {
      businessId,
      purchaseOrderId,
      decision: body.decision,
      comment: body.comment ?? null,
    });
    return Response.json(result);
  });
}
