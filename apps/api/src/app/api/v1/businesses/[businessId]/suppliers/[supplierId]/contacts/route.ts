import { z } from "zod";
import { requireAuthenticatedActor } from "@/lib/auth/supabase-request";
import { parseJsonBody, safely } from "@/lib/api/route-utils";
import { addSupplierContact } from "@/lib/procurement/procurement";
import { uuidSchema } from "@/lib/procurement/route-utils";

const contactSchema = z
  .object({
    fullName: z.string().trim().min(1).max(200),
    title: z.string().trim().max(200).nullable().optional(),
    email: z.string().trim().email().max(320).nullable().optional(),
    phone: z.string().trim().max(80).nullable().optional(),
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
    const body = contactSchema.parse(await parseJsonBody(request));
    const contact = await addSupplierContact(actor, {
      businessId,
      supplierId,
      ...body,
      title: body.title ?? null,
      email: body.email ?? null,
      phone: body.phone ?? null,
    });
    return Response.json({ contact }, { status: 201 });
  });
}
