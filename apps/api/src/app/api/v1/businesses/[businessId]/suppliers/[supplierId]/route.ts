import { z } from "zod";
import { requireAuthenticatedActor } from "@/lib/auth/supabase-request";
import { parseJsonBody, safely } from "@/lib/api/route-utils";
import {
  getSupplierDetails,
  updateSupplierStatus,
} from "@/lib/procurement/procurement";
import { uuidSchema } from "@/lib/procurement/route-utils";

const statusSchema = z
  .object({ status: z.enum(["active", "inactive", "archived"]) })
  .strict();

interface RouteContext {
  params: Promise<{ businessId: string; supplierId: string }>;
}

export async function GET(request: Request, context: RouteContext) {
  return safely(async () => {
    const actor = await requireAuthenticatedActor(request);
    const { businessId: rawBusinessId, supplierId: rawSupplierId } =
      await context.params;
    const businessId = uuidSchema.parse(rawBusinessId);
    const supplierId = uuidSchema.parse(rawSupplierId);
    return Response.json({
      ...(await getSupplierDetails(actor, businessId, supplierId)),
    });
  });
}

export async function PATCH(request: Request, context: RouteContext) {
  return safely(async () => {
    const actor = await requireAuthenticatedActor(request);
    const { businessId: rawBusinessId, supplierId: rawSupplierId } =
      await context.params;
    const businessId = uuidSchema.parse(rawBusinessId);
    const supplierId = uuidSchema.parse(rawSupplierId);
    const body = statusSchema.parse(await parseJsonBody(request));
    const supplier = await updateSupplierStatus(actor, {
      businessId,
      supplierId,
      status: body.status,
    });
    return Response.json({ supplier });
  });
}
