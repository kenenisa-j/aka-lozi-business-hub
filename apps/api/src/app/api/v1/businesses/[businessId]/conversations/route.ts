import { z } from "zod";
import { requireAuthenticatedActor } from "@/lib/auth/supabase-request";
import { parseJsonBody, safely } from "@/lib/api/route-utils";
import { createConversation, listConversations } from "@/lib/communication/communication";

const uuidSchema = z.string().uuid();

const createSchema = z
  .object({
    participantUserIds: z.array(uuidSchema).min(1).max(50),
    title: z.string().trim().max(120).nullish(),
  })
  .strict();

interface RouteContext {
  params: Promise<{ businessId: string }>;
}

export async function GET(request: Request, context: RouteContext) {
  return safely(async () => {
    const actor = await requireAuthenticatedActor(request);
    const businessId = uuidSchema.parse((await context.params).businessId);
    return Response.json(await listConversations(actor, businessId));
  });
}

export async function POST(request: Request, context: RouteContext) {
  return safely(async () => {
    const actor = await requireAuthenticatedActor(request);
    const businessId = uuidSchema.parse((await context.params).businessId);
    const body = createSchema.parse(await parseJsonBody(request));
    const result = await createConversation(actor, {
      businessId,
      participantUserIds: body.participantUserIds,
      title: body.title ?? null,
    });
    return Response.json(result, { status: result.created ? 201 : 200 });
  });
}
