import { z } from "zod";
import { requireAuthenticatedActor } from "@/lib/auth/supabase-request";
import { parseJsonBody, safely } from "@/lib/api/route-utils";
import { acceptOperatorInvite } from "@/lib/sales/operator-invites";

const acceptSchema = z.object({ code: z.string().trim().min(6).max(40) }).strict();

export async function POST(request: Request) {
  return safely(async () => {
    const actor = await requireAuthenticatedActor(request);
    const body = acceptSchema.parse(await parseJsonBody(request));
    return Response.json(await acceptOperatorInvite(actor, { code: body.code }), { status: 201 });
  });
}
