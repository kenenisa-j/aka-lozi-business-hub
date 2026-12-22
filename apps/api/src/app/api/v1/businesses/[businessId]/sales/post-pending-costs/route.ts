import { z } from "zod";
import { requireAuthenticatedActor } from "@/lib/auth/supabase-request";
import { safely } from "@/lib/api/route-utils";
import { postPendingCosts } from "@/lib/sales/sales";

interface RouteContext {
  params: Promise<{ businessId: string }>;
}

/** Founders only: post the cost of sales that were waiting for a cost. Safe to repeat. */
export async function POST(request: Request, context: RouteContext) {
  return safely(async () => {
    const actor = await requireAuthenticatedActor(request);
    const businessId = z.string().uuid().parse((await context.params).businessId);
    return Response.json(await postPendingCosts(actor, businessId));
  });
}
