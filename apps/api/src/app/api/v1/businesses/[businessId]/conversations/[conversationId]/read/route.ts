import { z } from "zod";
import { requireAuthenticatedActor } from "@/lib/auth/supabase-request";
import { safely } from "@/lib/api/route-utils";
import { markConversationRead } from "@/lib/communication/communication";

const uuidSchema = z.string().uuid();

interface RouteContext {
  params: Promise<{ businessId: string; conversationId: string }>;
}

export async function POST(request: Request, context: RouteContext) {
  return safely(async () => {
    const actor = await requireAuthenticatedActor(request);
    const params = await context.params;
    return Response.json(
      await markConversationRead(
        actor,
        uuidSchema.parse(params.businessId),
        uuidSchema.parse(params.conversationId),
      ),
    );
  });
}
