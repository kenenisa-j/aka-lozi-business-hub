import { z } from "zod";
import { requireAuthenticatedActor } from "@/lib/auth/supabase-request";
import { parseJsonBody, safely } from "@/lib/api/route-utils";
import { fulfillRequest } from "@/lib/stock-requests/stock-requests";

const bodySchema = z
  .object({
    clientFulfillmentId: z.string().uuid(),
    fulfilledOn: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
    receivedByName: z.string().max(120).nullish(),
    notes: z.string().max(500).nullish(),
    lines: z.array(z.object({ requestItemId: z.string().uuid(), quantity: z.string().max(16) }).strict()).min(1).max(40),
  })
  .strict();

interface RouteContext {
  params: Promise<{ businessId: string; requestId: string }>;
}

/** Founders with the fulfil permission. Issues stock: the actual quantities only. */
export async function POST(request: Request, context: RouteContext) {
  return safely(async () => {
    const actor = await requireAuthenticatedActor(request);
    const p = await context.params;
    const body = bodySchema.parse(await parseJsonBody(request));
    const result = await fulfillRequest(actor, { businessId: z.string().uuid().parse(p.businessId), requestId: z.string().uuid().parse(p.requestId), ...body });
    return Response.json(result, { status: result.replayed ? 200 : 201 });
  });
}
