import { z } from "zod";
import { requireAuthenticatedActor } from "@/lib/auth/supabase-request";
import { parseJsonBody, safely } from "@/lib/api/route-utils";
import { confirmHandover } from "@/lib/cash/handovers";

const bodySchema = z
  .object({ action: z.enum(["confirm", "dispute"]), receivedAmount: z.string().max(20).optional(), note: z.string().max(500).nullish() })
  .strict();

interface RouteContext {
  params: Promise<{ businessId: string; handoverId: string }>;
}

/** Only the founder named to receive the cash. Needs a live connection: never queued. */
export async function POST(request: Request, context: RouteContext) {
  return safely(async () => {
    const actor = await requireAuthenticatedActor(request);
    const p = await context.params;
    const body = bodySchema.parse(await parseJsonBody(request));
    return Response.json(
      await confirmHandover(actor, { businessId: z.string().uuid().parse(p.businessId), handoverId: z.string().uuid().parse(p.handoverId), ...body }),
    );
  });
}
