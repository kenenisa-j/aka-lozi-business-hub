import { z } from "zod";
import { requireAuthenticatedActor } from "@/lib/auth/supabase-request";
import { parseJsonBody, safely } from "@/lib/api/route-utils";
import { voidSale } from "@/lib/sales/sales";

const bodySchema = z
  .object({
    reason: z.string().trim().min(3).max(500),
    restoreStock: z.boolean(),
  })
  .strict();

interface RouteContext {
  params: Promise<{ businessId: string; saleId: string }>;
}

/** Founders only. Stock goes back only when `restoreStock` confirms the products came back. */
export async function POST(request: Request, context: RouteContext) {
  return safely(async () => {
    const actor = await requireAuthenticatedActor(request);
    const params = await context.params;
    const businessId = z.string().uuid().parse(params.businessId);
    const saleId = z.string().uuid().parse(params.saleId);
    const body = bodySchema.parse(await parseJsonBody(request));
    return Response.json(await voidSale(actor, { businessId, saleId, ...body }));
  });
}
