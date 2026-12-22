import { z } from "zod";
import { requireAuthenticatedActor } from "@/lib/auth/supabase-request";
import { parseJsonBody, safely } from "@/lib/api/route-utils";
import { cancelRequest } from "@/lib/stock-requests/stock-requests";

const bodySchema = z.object({ reason: z.string().trim().min(3).max(500) }).strict();

interface RouteContext {
  params: Promise<{ businessId: string; requestId: string }>;
}

/** The requester (while it is a draft or waiting), or a founder who decides requests. */
export async function POST(request: Request, context: RouteContext) {
  return safely(async () => {
    const actor = await requireAuthenticatedActor(request);
    const p = await context.params;
    const body = bodySchema.parse(await parseJsonBody(request));
    return Response.json(
      await cancelRequest(actor, { businessId: z.string().uuid().parse(p.businessId), requestId: z.string().uuid().parse(p.requestId), reason: body.reason }),
    );
  });
}
