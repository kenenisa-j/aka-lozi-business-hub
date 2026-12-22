import { z } from "zod";
import { requireAuthenticatedActor } from "@/lib/auth/supabase-request";
import { parseJsonBody, safely } from "@/lib/api/route-utils";
import { updateSellableProduct } from "@/lib/sales/products";

const uuidSchema = z.string().uuid();
const updateSchema = z
  .object({
    name: z.string().trim().min(1).max(120).optional(),
    sizeLabel: z.string().trim().min(1).max(40).optional(),
    isActive: z.boolean().optional(),
  })
  .strict()
  .refine((value) => Object.keys(value).length > 0, "Nothing to change");

interface RouteContext {
  params: Promise<{ businessId: string; productId: string }>;
}

export async function PATCH(request: Request, context: RouteContext) {
  return safely(async () => {
    const actor = await requireAuthenticatedActor(request);
    const params = await context.params;
    const body = updateSchema.parse(await parseJsonBody(request));
    return Response.json(
      await updateSellableProduct(actor, {
        businessId: uuidSchema.parse(params.businessId),
        productId: uuidSchema.parse(params.productId),
        ...body,
      }),
    );
  });
}
