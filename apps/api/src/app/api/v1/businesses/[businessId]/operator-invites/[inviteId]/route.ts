import { z } from "zod";
import { requireAuthenticatedActor } from "@/lib/auth/supabase-request";
import { safely } from "@/lib/api/route-utils";
import { revokeOperatorInvite } from "@/lib/sales/operator-invites";

const uuidSchema = z.string().uuid();

interface RouteContext {
  params: Promise<{ businessId: string; inviteId: string }>;
}

export async function DELETE(request: Request, context: RouteContext) {
  return safely(async () => {
    const actor = await requireAuthenticatedActor(request);
    const params = await context.params;
    return Response.json(
      await revokeOperatorInvite(actor, {
        businessId: uuidSchema.parse(params.businessId),
        inviteId: uuidSchema.parse(params.inviteId),
      }),
    );
  });
}
