import { z } from "zod";
import { requireAuthenticatedActor } from "@/lib/auth/supabase-request";
import { parseJsonBody, safely } from "@/lib/api/route-utils";
import { getBatch } from "@/lib/production/production";

interface RouteContext {
  params: Promise<{ businessId: string; batchId: string }>;
}

export async function GET(request: Request, context: RouteContext) {
  return safely(async () => {
    const actor = await requireAuthenticatedActor(request);
    const p = await context.params;
    return Response.json(
      await getBatch(actor, { businessId: z.string().uuid().parse(p.businessId), batchId: z.string().uuid().parse(p.batchId) }),
    );
  });
}
