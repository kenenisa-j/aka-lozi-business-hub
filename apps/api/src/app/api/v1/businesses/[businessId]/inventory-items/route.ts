import { z } from "zod";
import { requireAuthenticatedActor } from "@/lib/auth/supabase-request";
import { parseJsonBody, safely } from "@/lib/api/route-utils";
import {
  createInventoryItem,
  listInventoryItems,
} from "@/lib/procurement/procurement";
import { uuidSchema } from "@/lib/procurement/route-utils";

const itemSchema = z
  .object({
    itemCode: z.string().trim().min(1).max(80),
    name: z.string().trim().min(1).max(300),
    category: z.enum([
      "peanuts",
      "packaging_materials",
      "jars_and_lids",
      "labels",
      "other_raw_materials",
      "production_equipment",
      "maintenance_materials",
      "other_business_supplies",
    ]),
    baseUnit: z.string().trim().min(1).max(32),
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
    const items = await listInventoryItems(actor, businessId);
    return Response.json({ items });
  });
}

export async function POST(request: Request, context: RouteContext) {
  return safely(async () => {
    const actor = await requireAuthenticatedActor(request);
    const { businessId: rawBusinessId } = await context.params;
    const businessId = uuidSchema.parse(rawBusinessId);
    const body = itemSchema.parse(await parseJsonBody(request));
    const item = await createInventoryItem(actor, { businessId, ...body });
    return Response.json({ item }, { status: 201 });
  });
}
