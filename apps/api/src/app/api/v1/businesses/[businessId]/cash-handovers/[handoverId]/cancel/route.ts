import { z } from "zod";
import { requireAuthenticatedActor } from "@/lib/auth/supabase-request";
import { parseJsonBody, safely } from "@/lib/api/route-utils";
import { cancelHandover } from "@/lib/cash/handovers";

const bodySchema = z.object({ reason: z.string().trim().min(3).max(500) }).strict();

interface RouteContext {
  params: Promise<{ businessId: string; handoverId: string }>;
}

export async function POST(request: Request, context: RouteContext) {
  return safely(async () => {
    const actor = await requireAuthenticatedActor(request);
    const p = await context.params;
    const body = bodySchema.parse(await parseJsonBody(request));
    return Response.json(
      await cancelHandover(actor, { businessId: z.string().uuid().parse(p.businessId), handoverId: z.string().uuid().parse(p.handoverId), reason: body.reason }),
    );
  });
}
