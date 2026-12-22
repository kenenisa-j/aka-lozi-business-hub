import { z } from "zod";
import { requireAuthenticatedActor } from "@/lib/auth/supabase-request";
import { parseJsonBody, safely } from "@/lib/api/route-utils";
import { decideRequest } from "@/lib/stock-requests/stock-requests";

const bodySchema = z
  .object({
    intent: z.enum(["approve", "reject"]),
    comment: z.string().max(500).nullish(),
    lines: z.array(z.object({ requestItemId: z.string().uuid(), approvedQuantity: z.string().max(16) }).strict()).max(40).optional(),
  })
  .strict();

interface RouteContext {
  params: Promise<{ businessId: string; requestId: string }>;
}

/** Founders only. Approving or rejecting never changes stock. */
export async function POST(request: Request, context: RouteContext) {
  return safely(async () => {
    const actor = await requireAuthenticatedActor(request);
    const p = await context.params;
    const body = bodySchema.parse(await parseJsonBody(request));
    return Response.json(
      await decideRequest(actor, { businessId: z.string().uuid().parse(p.businessId), requestId: z.string().uuid().parse(p.requestId), ...body }),
    );
  });
}
