import { z } from "zod";
import { requireAuthenticatedActor } from "@/lib/auth/supabase-request";
import { parseJsonBody, safely } from "@/lib/api/route-utils";
import { addSupplierAddress } from "@/lib/procurement/procurement";
import { uuidSchema } from "@/lib/procurement/route-utils";

const addressSchema = z
  .object({
    addressType: z.enum(["registered", "billing", "delivery"]),
    line1: z.string().trim().min(1).max(300),
    line2: z.string().trim().max(300).nullable().optional(),
    city: z.string().trim().max(100).nullable().optional(),
    region: z.string().trim().max(100).nullable().optional(),
    postalCode: z.string().trim().max(32).nullable().optional(),
    country: z.string().trim().min(1).max(100).optional(),
    isPrimary: z.boolean().optional(),
  })
  .strict();

interface RouteContext {
  params: Promise<{ businessId: string; supplierId: string }>;
}

export async function POST(request: Request, context: RouteContext) {
  return safely(async () => {
    const actor = await requireAuthenticatedActor(request);
    const { businessId: rawBusinessId, supplierId: rawSupplierId } =
      await context.params;
    const businessId = uuidSchema.parse(rawBusinessId);
    const supplierId = uuidSchema.parse(rawSupplierId);
    const body = addressSchema.parse(await parseJsonBody(request));
    const address = await addSupplierAddress(actor, {
      businessId,
      supplierId,
      ...body,
      line2: body.line2 ?? null,
      city: body.city ?? null,
      region: body.region ?? null,
      postalCode: body.postalCode ?? null,
    });
    return Response.json({ address }, { status: 201 });
  });
}
