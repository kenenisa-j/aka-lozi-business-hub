import { z } from "zod";
import { requireAuthenticatedActor } from "@/lib/auth/supabase-request";
import { safely } from "@/lib/api/route-utils";
import { getSale } from "@/lib/sales/sales";

interface RouteContext {
  params: Promise<{ businessId: string; saleId: string }>;
}

export async function GET(request: Request, context: RouteContext) {
  return safely(async () => {
    const actor = await requireAuthenticatedActor(request);
    const params = await context.params;
    const businessId = z.string().uuid().parse(params.businessId);
    const saleId = z.string().uuid().parse(params.saleId);
    return Response.json(await getSale(actor, { businessId, saleId }));
  });
}
