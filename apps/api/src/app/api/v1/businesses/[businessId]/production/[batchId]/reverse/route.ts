import { z } from "zod";
import { requireAuthenticatedActor } from "@/lib/auth/supabase-request";
import { parseJsonBody, safely } from "@/lib/api/route-utils";
import { reverseBatch } from "@/lib/production/production";

const bodySchema = z.object({ reason: z.string().trim().min(3).max(500) }).strict();

interface RouteContext {
  params: Promise<{ businessId: string; batchId: string }>;
}

/** Founders only: undo a completed batch with opposite stock movements. */
export async function POST(request: Request, context: RouteContext) {
  return safely(async () => {
    const actor = await requireAuthenticatedActor(request);
    const p = await context.params;
    const body = bodySchema.parse(await parseJsonBody(request));
    return Response.json(
      await reverseBatch(actor, {
        businessId: z.string().uuid().parse(p.businessId),
        batchId: z.string().uuid().parse(p.batchId),
        reason: body.reason,
      }),
    );
  });
}
