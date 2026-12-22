import { z } from "zod";
import { requireAuthenticatedActor } from "@/lib/auth/supabase-request";
import { parseJsonBody, safely } from "@/lib/api/route-utils";
import { handoverReport } from "@/lib/cash/handovers";

interface RouteContext {
  params: Promise<{ businessId: string }>;
}

export async function GET(request: Request, context: RouteContext) {
  return safely(async () => {
    const actor = await requireAuthenticatedActor(request);
    const businessId = z.string().uuid().parse((await context.params).businessId);
    const q = new URL(request.url).searchParams;
    const from = z.string().regex(/^\d{4}-\d{2}-\d{2}$/).parse(q.get("from"));
    const to = z.string().regex(/^\d{4}-\d{2}-\d{2}$/).parse(q.get("to"));
    return Response.json(await handoverReport(actor, { businessId, from, to, operatorId: q.get("operatorId") ?? undefined }));
  });
}
