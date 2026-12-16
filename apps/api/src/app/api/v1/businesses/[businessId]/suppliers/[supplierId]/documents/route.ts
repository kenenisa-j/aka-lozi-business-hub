import { z } from "zod";
import { requireAuthenticatedActor } from "@/lib/auth/supabase-request";
import { parseJsonBody, safely } from "@/lib/api/route-utils";
import { addSupplierDocument } from "@/lib/procurement/procurement";
import { uuidSchema } from "@/lib/procurement/route-utils";

const documentSchema = z
  .object({
    documentType: z.string().trim().min(1).max(100),
    fileName: z.string().trim().min(1).max(255),
    storageKey: z.string().trim().min(1).max(1024),
    contentType: z.string().trim().min(1).max(200),
    fileSizeBytes: z.number().int().positive().max(50 * 1024 * 1024),
    sha256: z.string().regex(/^[0-9a-f]{64}$/i).nullable().optional(),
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
    const body = documentSchema.parse(await parseJsonBody(request));
    const document = await addSupplierDocument(actor, {
      businessId,
      supplierId,
      ...body,
      sha256: body.sha256 ?? null,
    });
    return Response.json({ document }, { status: 201 });
  });
}
