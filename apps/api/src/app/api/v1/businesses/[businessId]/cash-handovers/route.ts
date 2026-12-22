import { z } from "zod";
import { requireAuthenticatedActor } from "@/lib/auth/supabase-request";
import { parseJsonBody, safely } from "@/lib/api/route-utils";
import { listHandovers, saveHandover } from "@/lib/cash/handovers";

const bodySchema = z
  .object({
    clientHandoverId: z.string().uuid(),
    receivingFounderId: z.string().uuid(),
    amount: z.string().max(20),
    handoverAt: z.string().max(40),
    businessDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullish(),
    closingId: z.string().uuid().nullish(),
    notes: z.string().max(600).nullish(),
    submit: z.boolean(),
  })
  .strict();

interface RouteContext {
  params: Promise<{ businessId: string }>;
}

export async function GET(request: Request, context: RouteContext) {
  return safely(async () => {
    const actor = await requireAuthenticatedActor(request);
    const businessId = z.string().uuid().parse((await context.params).businessId);
    const q = new URL(request.url).searchParams;
    return Response.json(
      await listHandovers(actor, {
        businessId,
        status: q.get("status") ?? undefined,
        operatorId: q.get("operatorId") ?? undefined,
        q: q.get("q") ?? undefined,
        from: q.get("from") ?? undefined,
        to: q.get("to") ?? undefined,
        limit: Number(q.get("limit") ?? "50") || 50,
        offset: Number(q.get("offset") ?? "0") || 0,
      }),
    );
  });
}

/** Sales operators only (checked in the service). */
export async function POST(request: Request, context: RouteContext) {
  return safely(async () => {
    const actor = await requireAuthenticatedActor(request);
    const businessId = z.string().uuid().parse((await context.params).businessId);
    const body = bodySchema.parse(await parseJsonBody(request));
    const result = await saveHandover(actor, { businessId, ...body });
    return Response.json(result, { status: result.replayed ? 200 : 201 });
  });
}
