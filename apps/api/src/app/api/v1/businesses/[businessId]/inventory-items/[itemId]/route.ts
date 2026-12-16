import { z } from "zod";
import { requireAuthenticatedActor } from "@/lib/auth/supabase-request";
import { parseJsonBody, safely } from "@/lib/api/route-utils";
import {
  getInventoryItemDetails,
  updateInventoryItem,
} from "@/lib/procurement/inventory-management";
import { uuidSchema } from "@/lib/procurement/route-utils";

const updateItemSchema = z
  .object({
    itemCode: z.string().trim().min(1).max(64).optional(),
    name: z.string().trim().min(1).max(160).optional(),
    description: z.string().trim().max(1000).nullable().optional(),
    baseUnit: z.string().trim().min(1).max(32).optional(),
    isActive: z.boolean().optional(),
  })
  .strict();

interface RouteContext {
  params: Promise<{ businessId: string; itemId: string }>;
}

export async function GET(request: Request, context: RouteContext) {
  return safely(async () => {
    const actor = await requireAuthenticatedActor(request);
    const { businessId: rawBusinessId, itemId: rawItemId } = await context.params;
    const businessId = uuidSchema.parse(rawBusinessId);
    const itemId = uuidSchema.parse(rawItemId);
    const item = await getInventoryItemDetails(actor, businessId, itemId);
    return Response.json({ item });
  });
}

export async function PATCH(request: Request, context: RouteContext) {
  return safely(async () => {
    const actor = await requireAuthenticatedActor(request);
    const { businessId: rawBusinessId, itemId: rawItemId } = await context.params;
    const businessId = uuidSchema.parse(rawBusinessId);
    const itemId = uuidSchema.parse(rawItemId);
    const body = updateItemSchema.parse(await parseJsonBody(request));
    const item = await updateInventoryItem(actor, {
      businessId,
      itemId,
      ...body,
    });
    return Response.json({ item });
  });
}
