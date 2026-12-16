import { z } from "zod";
import { requireAuthenticatedActor } from "@/lib/auth/supabase-request";
import { parseJsonBody, safely } from "@/lib/api/route-utils";
import { createSupplier, listSuppliers } from "@/lib/procurement/procurement";
import { uuidSchema } from "@/lib/procurement/route-utils";

const supplierSchema = z
  .object({
    name: z.string().trim().min(1).max(300),
    registrationNumber: z.string().trim().max(200).nullable().optional(),
    taxNumber: z.string().trim().max(200).nullable().optional(),
    email: z.string().trim().email().max(320).nullable().optional(),
    phone: z.string().trim().max(80).nullable().optional(),
    notes: z.string().trim().max(4000).nullable().optional(),
  })
  .strict();

interface RouteContext {
  params: Promise<{ businessId: string }>;
}

export async function GET(request: Request, context: RouteContext) {
  return safely(async () => {
    const actor = await requireAuthenticatedActor(request);
    const { businessId: rawBusinessId } = await context.params;
    const businessId = uuidSchema.parse(rawBusinessId);
    const suppliers = await listSuppliers(actor, businessId);
    return Response.json({ suppliers });
  });
}

export async function POST(request: Request, context: RouteContext) {
  return safely(async () => {
    const actor = await requireAuthenticatedActor(request);
    const { businessId: rawBusinessId } = await context.params;
    const businessId = uuidSchema.parse(rawBusinessId);
    const body = supplierSchema.parse(await parseJsonBody(request));
    const supplier = await createSupplier(actor, {
      businessId,
      ...body,
      registrationNumber: body.registrationNumber ?? null,
      taxNumber: body.taxNumber ?? null,
      email: body.email ?? null,
      phone: body.phone ?? null,
      notes: body.notes ?? null,
    });
    return Response.json({ supplier }, { status: 201 });
  });
}
