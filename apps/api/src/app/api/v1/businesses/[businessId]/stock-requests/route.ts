import { z } from "zod";
import { requireAuthenticatedActor } from "@/lib/auth/supabase-request";
import { parseJsonBody, safely } from "@/lib/api/route-utils";
import { listRequests, saveRequest } from "@/lib/stock-requests/stock-requests";

const uuid = z.string().uuid();
const bodySchema = z
  .object({
    clientRequestId: z.string().uuid(),
    requestDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
    priority: z.enum(["normal", "urgent"]).nullish(),
    reason: z.string().max(600),
    notes: z.string().max(1100).nullish(),
    submit: z.boolean(),
    items: z.array(z.object({ inventoryItemId: z.string().uuid(), quantity: z.string().max(16), unit: z.string().max(20) }).strict()).max(40),
  })
  .strict();

interface RouteContext {
  params: Promise<{ businessId: string }>;
}

export async function GET(request: Request, context: RouteContext) {
  return safely(async () => {
    const actor = await requireAuthenticatedActor(request);
    const businessId = uuid.parse((await context.params).businessId);
    const q = new URL(request.url).searchParams;
    return Response.json(
      await listRequests(actor, {
        businessId,
        status: q.get("status") ?? undefined,
        q: q.get("q") ?? undefined,
        from: q.get("from") ?? undefined,
        to: q.get("to") ?? undefined,
        limit: Number(q.get("limit") ?? "50") || 50,
        offset: Number(q.get("offset") ?? "0") || 0,
      }),
    );
  });
}

/** Operators only (checked in the service). Saves a draft or submits the request. */
export async function POST(request: Request, context: RouteContext) {
  return safely(async () => {
    const actor = await requireAuthenticatedActor(request);
    const businessId = uuid.parse((await context.params).businessId);
    const body = bodySchema.parse(await parseJsonBody(request));
    const result = await saveRequest(actor, { businessId, ...body });
    return Response.json(result, { status: result.replayed ? 200 : 201 });
  });
}
