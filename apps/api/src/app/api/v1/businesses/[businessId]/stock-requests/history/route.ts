import { z } from "zod";
import { requireAuthenticatedActor } from "@/lib/auth/supabase-request";
import { parseJsonBody, safely } from "@/lib/api/route-utils";
import { requestHistory } from "@/lib/stock-requests/stock-requests";

interface RouteContext {
  params: Promise<{ businessId: string }>;
}

export async function GET(request: Request, context: RouteContext) {
  return safely(async () => {
    const actor = await requireAuthenticatedActor(request);
    const businessId = z.string().uuid().parse((await context.params).businessId);
    const q = new URL(request.url).searchParams;
    return Response.json(
      await requestHistory(actor, {
        businessId,
        kind: q.get("kind") ?? undefined,
        q: q.get("q") ?? undefined,
        from: q.get("from") ?? undefined,
        to: q.get("to") ?? undefined,
        limit: Number(q.get("limit") ?? "50") || 50,
        offset: Number(q.get("offset") ?? "0") || 0,
      }),
    );
  });
}
