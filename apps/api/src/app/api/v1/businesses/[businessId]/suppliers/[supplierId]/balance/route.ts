import { requireAuthenticatedActor } from "@/lib/auth/supabase-request";
import { safely } from "@/lib/api/route-utils";
import { getSupplierOutstandingBalance } from "@/lib/procurement/procurement";
import { uuidSchema } from "@/lib/procurement/route-utils";

interface RouteContext {
  params: Promise<{ businessId: string; supplierId: string }>;
}

export async function GET(request: Request, context: RouteContext) {
  return safely(async () => {
    const actor = await requireAuthenticatedActor(request);
    const { businessId: rawBusinessId, supplierId: rawSupplierId } =
      await context.params;
    const businessId = uuidSchema.parse(rawBusinessId);
    const supplierId = uuidSchema.parse(rawSupplierId);
    const balance = await getSupplierOutstandingBalance(
      actor,
      businessId,
      supplierId,
    );
    return Response.json({ balance });
  });
}
