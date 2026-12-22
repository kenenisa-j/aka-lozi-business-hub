import { z } from "zod";
import { requireAuthenticatedActor } from "@/lib/auth/supabase-request";
import { parseJsonBody, safely } from "@/lib/api/route-utils";
import { createOperatorInvite, listOperatorInvites } from "@/lib/sales/operator-invites";

const uuidSchema = z.string().uuid();
const createSchema = z.object({ label: z.string().trim().max(80).nullable().optional() }).strict();

interface RouteContext {
  params: Promise<{ businessId: string }>;
}

export async function GET(request: Request, context: RouteContext) {
  return safely(async () => {
    const actor = await requireAuthenticatedActor(request);
    const businessId = uuidSchema.parse((await context.params).businessId);
    return Response.json(await listOperatorInvites(actor, businessId));
  });
}

export async function POST(request: Request, context: RouteContext) {
  return safely(async () => {
    const actor = await requireAuthenticatedActor(request);
    const businessId = uuidSchema.parse((await context.params).businessId);
    const body = createSchema.parse(await parseJsonBody(request));
    return Response.json(await createOperatorInvite(actor, { businessId, label: body.label }), {
      status: 201,
    });
  });
}
