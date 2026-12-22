import { z } from "zod";
import { requireAuthenticatedActor } from "@/lib/auth/supabase-request";
import { parseJsonBody, safely } from "@/lib/api/route-utils";
import {
  createSellableProduct,
  listSellableProducts,
} from "@/lib/sales/products";

const uuidSchema = z.string().uuid();
const createSchema = z
  .object({
    name: z.string().trim().min(1).max(120),
    sizeLabel: z.string().trim().min(1).max(40),
    unitLabel: z.string().trim().min(1).max(32).optional(),
    price: z.string().trim().min(1).max(20),
  })
  .strict();

interface RouteContext {
  params: Promise<{ businessId: string }>;
}

export async function GET(request: Request, context: RouteContext) {
  return safely(async () => {
    const actor = await requireAuthenticatedActor(request);
    const businessId = uuidSchema.parse((await context.params).businessId);
    return Response.json(await listSellableProducts(actor, businessId));
  });
}

export async function POST(request: Request, context: RouteContext) {
  return safely(async () => {
    const actor = await requireAuthenticatedActor(request);
    const businessId = uuidSchema.parse((await context.params).businessId);
    const body = createSchema.parse(await parseJsonBody(request));
    return Response.json(await createSellableProduct(actor, { businessId, ...body }), { status: 201 });
  });
}
