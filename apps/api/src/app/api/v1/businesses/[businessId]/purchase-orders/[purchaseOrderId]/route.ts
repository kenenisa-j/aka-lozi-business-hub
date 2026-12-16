import { requireAuthenticatedActor } from "@/lib/auth/supabase-request";
import { safely } from "@/lib/api/route-utils";
import {
  getPurchaseOrder,
} from "@/lib/procurement/procurement";
import { uuidSchema } from "@/lib/procurement/route-utils";

interface RouteContext {
  params: Promise<{ businessId: string; purchaseOrderId: string }>;
}

export async function GET(request: Request, context: RouteContext) {
  return safely(async () => {
    const actor = await requireAuthenticatedActor(request);
    const { businessId: rawBusinessId, purchaseOrderId: rawPurchaseOrderId } =
      await context.params;
    const businessId = uuidSchema.parse(rawBusinessId);
    const purchaseOrderId = uuidSchema.parse(rawPurchaseOrderId);
    return Response.json(
      await getPurchaseOrder(actor, businessId, purchaseOrderId),
    );
  });
}
