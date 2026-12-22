import { z } from "zod";
import { requireAuthenticatedActor } from "@/lib/auth/supabase-request";
import { parseJsonBody, safely } from "@/lib/api/route-utils";
import { markNotificationsRead } from "@/lib/communication/communication";

const uuidSchema = z.string().uuid();

const readSchema = z
  .object({ ids: z.array(uuidSchema).min(1).max(200).optional() })
  .strict();

interface RouteContext {
  params: Promise<{ businessId: string }>;
}

export async function POST(request: Request, context: RouteContext) {
  return safely(async () => {
    const actor = await requireAuthenticatedActor(request);
    const businessId = uuidSchema.parse((await context.params).businessId);
    const body = readSchema.parse(await parseJsonBody(request));
    return Response.json(await markNotificationsRead(actor, businessId, body.ids));
  });
}
