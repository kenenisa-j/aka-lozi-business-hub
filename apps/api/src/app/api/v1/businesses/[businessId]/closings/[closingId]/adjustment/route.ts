import { z } from "zod";
import { requireAuthenticatedActor } from "@/lib/auth/supabase-request";
import { parseJsonBody, safely } from "@/lib/api/route-utils";
import { authorizeAdjustment } from "@/lib/cash/closings";

const bodySchema = z.object({ comment: z.string().trim().min(3).max(500) }).strict();

interface RouteContext {
  params: Promise<{ businessId: string; closingId: string }>;
}

/** Founders only, after accepting. This is the only place a cash difference is posted to the books. */
export async function POST(request: Request, context: RouteContext) {
  return safely(async () => {
    const actor = await requireAuthenticatedActor(request);
    const p = await context.params;
    const body = bodySchema.parse(await parseJsonBody(request));
    return Response.json(
      await authorizeAdjustment(actor, { businessId: z.string().uuid().parse(p.businessId), closingId: z.string().uuid().parse(p.closingId), comment: body.comment }),
    );
  });
}
