import { z } from "zod";
import { requireAuthenticatedActor } from "@/lib/auth/supabase-request";
import { parseJsonBody, safely } from "@/lib/api/route-utils";
import { listProductPrices, setProductPrice } from "@/lib/sales/products";

const uuidSchema = z.string().uuid();
const priceSchema = z.object({ price: z.string().trim().min(1).max(20) }).strict();

interface RouteContext {
  params: Promise<{ businessId: string; productId: string }>;
}

export async function GET(request: Request, context: RouteContext) {
  return safely(async () => {
    const actor = await requireAuthenticatedActor(request);
    const params = await context.params;
    return Response.json(
      await listProductPrices(actor, {
        businessId: uuidSchema.parse(params.businessId),
        productId: uuidSchema.parse(params.productId),
      }),
    );
  });
}

export async function POST(request: Request, context: RouteContext) {
  return safely(async () => {
    const actor = await requireAuthenticatedActor(request);
    const params = await context.params;
    const body = priceSchema.parse(await parseJsonBody(request));
    return Response.json(
      await setProductPrice(actor, {
        businessId: uuidSchema.parse(params.businessId),
        productId: uuidSchema.parse(params.productId),
        price: body.price,
      }),
      { status: 201 },
    );
  });
}
