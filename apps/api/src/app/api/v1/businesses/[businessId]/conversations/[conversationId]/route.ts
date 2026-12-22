import { z } from "zod";
import { requireAuthenticatedActor } from "@/lib/auth/supabase-request";
import { safely } from "@/lib/api/route-utils";
import { getConversation } from "@/lib/communication/communication";

const uuidSchema = z.string().uuid();

interface RouteContext {
  params: Promise<{ businessId: string; conversationId: string }>;
}

export async function GET(request: Request, context: RouteContext) {
  return safely(async () => {
    const actor = await requireAuthenticatedActor(request);
    const params = await context.params;
    return Response.json(
      await getConversation(
        actor,
        uuidSchema.parse(params.businessId),
        uuidSchema.parse(params.conversationId),
      ),
    );
  });
}
