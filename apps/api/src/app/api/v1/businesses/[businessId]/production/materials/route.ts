import { z } from "zod";
import { requireAuthenticatedActor } from "@/lib/auth/supabase-request";
import { parseJsonBody, safely } from "@/lib/api/route-utils";
import { listProductionMaterials } from "@/lib/production/production";

interface RouteContext {
  params: Promise<{ businessId: string }>;
}

export async function GET(request: Request, context: RouteContext) {
  return safely(async () => {
    const actor = await requireAuthenticatedActor(request);
    const businessId = z.string().uuid().parse((await context.params).businessId);
    return Response.json(await listProductionMaterials(actor, businessId));
  });
}
