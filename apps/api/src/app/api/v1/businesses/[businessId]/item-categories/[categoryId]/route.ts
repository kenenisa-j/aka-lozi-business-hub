import { z } from "zod";
import { requireAuthenticatedActor } from "@/lib/auth/supabase-request";
import { parseJsonBody, safely } from "@/lib/api/route-utils";
import { updateItemCategory } from "@/lib/procurement/item-categories";

const uuidSchema = z.string().uuid();
const updateSchema = z
  .object({
    name: z.string().trim().min(1).max(60).optional(),
    isActive: z.boolean().optional(),
  })
  .strict()
  .refine((value) => Object.keys(value).length > 0, "Nothing to change");

interface RouteContext {
  params: Promise<{ businessId: string; categoryId: string }>;
}

export async function PATCH(request: Request, context: RouteContext) {
  return safely(async () => {
    const actor = await requireAuthenticatedActor(request);
    const params = await context.params;
    const body = updateSchema.parse(await parseJsonBody(request));
    return Response.json(
      await updateItemCategory(actor, {
        businessId: uuidSchema.parse(params.businessId),
        categoryId: uuidSchema.parse(params.categoryId),
        ...body,
      }),
    );
  });
}
