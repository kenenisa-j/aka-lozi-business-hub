import { z } from "zod";
import { requireAuthenticatedActor } from "@/lib/auth/supabase-request";
import { parseJsonBody, safely } from "@/lib/api/route-utils";
import { reviewClosing } from "@/lib/cash/closings";

const bodySchema = z
  .object({ action: z.enum(["start_review", "accept", "needs_correction", "reopen"]), comment: z.string().max(500).nullish() })
  .strict();

interface RouteContext {
  params: Promise<{ businessId: string; closingId: string }>;
}

/** Founders only. Accept, ask for a correction, or reopen. The submitted figures are never edited. */
export async function POST(request: Request, context: RouteContext) {
  return safely(async () => {
    const actor = await requireAuthenticatedActor(request);
    const p = await context.params;
    const body = bodySchema.parse(await parseJsonBody(request));
    return Response.json(
      await reviewClosing(actor, { businessId: z.string().uuid().parse(p.businessId), closingId: z.string().uuid().parse(p.closingId), ...body }),
    );
  });
}
