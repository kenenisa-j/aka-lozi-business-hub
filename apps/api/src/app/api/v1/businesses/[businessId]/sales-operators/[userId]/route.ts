import { z } from "zod";
import { requireAuthenticatedActor } from "@/lib/auth/supabase-request";
import { parseJsonBody, safely } from "@/lib/api/route-utils";
import { setOperatorStatus } from "@/lib/sales/operator-invites";

const uuidSchema = z.string().uuid();
const statusSchema = z.object({ status: z.enum(["active", "suspended"]) }).strict();

interface RouteContext {
  params: Promise<{ businessId: string; userId: string }>;
}

export async function PATCH(request: Request, context: RouteContext) {
  return safely(async () => {
    const actor = await requireAuthenticatedActor(request);
    const params = await context.params;
    const body = statusSchema.parse(await parseJsonBody(request));
    return Response.json(
      await setOperatorStatus(actor, {
        businessId: uuidSchema.parse(params.businessId),
        userId: uuidSchema.parse(params.userId),
        status: body.status,
      }),
    );
  });
}
