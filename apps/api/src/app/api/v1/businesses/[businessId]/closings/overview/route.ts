import { z } from "zod";
import { requireAuthenticatedActor } from "@/lib/auth/supabase-request";
import { parseJsonBody, safely } from "@/lib/api/route-utils";
import { closingOverview } from "@/lib/cash/closings";

interface RouteContext {
  params: Promise<{ businessId: string }>;
}

export async function GET(request: Request, context: RouteContext) {
  return safely(async () => {
    const actor = await requireAuthenticatedActor(request);
    const businessId = z.string().uuid().parse((await context.params).businessId);
    const q = new URL(request.url).searchParams;
    return Response.json(await closingOverview(actor, { businessId, date: q.get("date") ?? undefined }));
  });
}
