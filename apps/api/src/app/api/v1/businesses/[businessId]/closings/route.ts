import { z } from "zod";
import { requireAuthenticatedActor } from "@/lib/auth/supabase-request";
import { parseJsonBody, safely } from "@/lib/api/route-utils";
import { listClosings, saveClosing } from "@/lib/cash/closings";

const bodySchema = z
  .object({
    clientClosingId: z.string().uuid(),
    businessDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
    countedCash: z.string().max(20),
    explanation: z.string().max(1100).nullish(),
    notes: z.string().max(1100).nullish(),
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
      await listClosings(actor, {
        businessId,
        status: q.get("status") ?? undefined,
        operatorId: q.get("operatorId") ?? undefined,
        from: q.get("from") ?? undefined,
        to: q.get("to") ?? undefined,
        outcome: q.get("outcome") ?? undefined,
        limit: Number(q.get("limit") ?? "50") || 50,
        offset: Number(q.get("offset") ?? "0") || 0,
      }),
    );
  });
}

/** Sales operators only (checked in the service). Saves a draft or submits the closing. */
export async function POST(request: Request, context: RouteContext) {
  return safely(async () => {
    const actor = await requireAuthenticatedActor(request);
    const businessId = z.string().uuid().parse((await context.params).businessId);
    const body = bodySchema.parse(await parseJsonBody(request));
    const result = await saveClosing(actor, { businessId, ...body });
    return Response.json(result, { status: result.replayed ? 200 : 201 });
  });
}
