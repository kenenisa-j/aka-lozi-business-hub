import { z } from "zod";
import { requireAuthenticatedActor } from "@/lib/auth/supabase-request";
import { parseJsonBody, safely } from "@/lib/api/route-utils";
import { listMessages, sendMessage } from "@/lib/communication/communication";

const uuidSchema = z.string().uuid();

const sendSchema = z
  .object({
    clientMessageId: uuidSchema,
    body: z.string().trim().min(1).max(4000),
  })
  .strict();

interface RouteContext {
  params: Promise<{ businessId: string; conversationId: string }>;
}

export async function GET(request: Request, context: RouteContext) {
  return safely(async () => {
    const actor = await requireAuthenticatedActor(request);
    const params = await context.params;
    const afterParam = new URL(request.url).searchParams.get("after");
    const after = afterParam ? z.coerce.date().parse(afterParam) : undefined;
    return Response.json(
      await listMessages(
        actor,
        uuidSchema.parse(params.businessId),
        uuidSchema.parse(params.conversationId),
        { after },
      ),
    );
  });
}

export async function POST(request: Request, context: RouteContext) {
  return safely(async () => {
    const actor = await requireAuthenticatedActor(request);
    const params = await context.params;
    const body = sendSchema.parse(await parseJsonBody(request));
    const result = await sendMessage(actor, {
      businessId: uuidSchema.parse(params.businessId),
      conversationId: uuidSchema.parse(params.conversationId),
      body: body.body,
      clientMessageId: body.clientMessageId,
    });
    return Response.json(result, { status: result.idempotent ? 200 : 201 });
  });
}
