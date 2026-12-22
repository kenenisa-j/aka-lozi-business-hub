import { z } from "zod";
import { requireAuthenticatedActor } from "@/lib/auth/supabase-request";
import { parseJsonBody, safely } from "@/lib/api/route-utils";
import { confirmReceipt } from "@/lib/stock-requests/stock-requests";

const bodySchema = z.object({ note: z.string().max(500).nullish() }).strict();

interface RouteContext {
  params: Promise<{ businessId: string; requestId: string; fulfillmentId: string }>;
}

/** The operator who asked confirms they received what was issued. */
export async function POST(request: Request, context: RouteContext) {
  return safely(async () => {
    const actor = await requireAuthenticatedActor(request);
    const p = await context.params;
    const body = bodySchema.parse(await parseJsonBody(request));
    return Response.json(
      await confirmReceipt(actor, {
        businessId: z.string().uuid().parse(p.businessId),
        requestId: z.string().uuid().parse(p.requestId),
        fulfillmentId: z.string().uuid().parse(p.fulfillmentId),
        note: body.note,
      }),
    );
  });
}
