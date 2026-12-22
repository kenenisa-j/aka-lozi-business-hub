import { z } from "zod";
import { requireAuthenticatedActor } from "@/lib/auth/supabase-request";
import { parseJsonBody, safely } from "@/lib/api/route-utils";
import { getRequest } from "@/lib/stock-requests/stock-requests";

interface RouteContext {
  params: Promise<{ businessId: string; requestId: string }>;
}

export async function GET(request: Request, context: RouteContext) {
  return safely(async () => {
    const actor = await requireAuthenticatedActor(request);
    const p = await context.params;
    return Response.json(await getRequest(actor, z.string().uuid().parse(p.businessId), z.string().uuid().parse(p.requestId)));
  });
}
