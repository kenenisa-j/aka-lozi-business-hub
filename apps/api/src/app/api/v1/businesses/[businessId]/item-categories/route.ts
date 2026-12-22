import { z } from "zod";
import { requireAuthenticatedActor } from "@/lib/auth/supabase-request";
import { parseJsonBody, safely } from "@/lib/api/route-utils";
import { createItemCategory, listItemCategories } from "@/lib/procurement/item-categories";

const uuidSchema = z.string().uuid();
const createSchema = z.object({ name: z.string().trim().min(1).max(60) }).strict();

interface RouteContext {
  params: Promise<{ businessId: string }>;
}

export async function GET(request: Request, context: RouteContext) {
  return safely(async () => {
    const actor = await requireAuthenticatedActor(request);
    const businessId = uuidSchema.parse((await context.params).businessId);
    return Response.json(await listItemCategories(actor, businessId));
  });
}

export async function POST(request: Request, context: RouteContext) {
  return safely(async () => {
    const actor = await requireAuthenticatedActor(request);
    const businessId = uuidSchema.parse((await context.params).businessId);
    const body = createSchema.parse(await parseJsonBody(request));
    const result = await createItemCategory(actor, { businessId, name: body.name });
    return Response.json(result, { status: result.created ? 201 : 200 });
  });
}
