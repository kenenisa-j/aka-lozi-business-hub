import { z } from "zod";
import { requireAuthenticatedActor } from "@/lib/auth/supabase-request";
import { parseJsonBody, safely } from "@/lib/api/route-utils";
import { recordStockConsumption } from "@/lib/procurement/inventory-management";
import {
  decimalSchema,
  idempotencyKey,
  moneySchema,
  uuidSchema,
} from "@/lib/procurement/route-utils";

const consumptionSchema = z
  .object({
    quantity: decimalSchema,
    purpose: z.enum([
      "internal_use",
      "damaged_or_spoiled",
      "operating_expense",
      "raw_material_production",
    ]),
    reason: z.string().trim().min(1).max(500),
    reference: z.string().trim().max(120).nullable().optional(),
    unitCost: moneySchema.optional(),
    entryDate: z
      .string()
      .trim()
      .regex(/^\d{4}-\d{2}-\d{2}$/)
      .optional(),
  })
  .strict();

interface RouteContext {
  params: Promise<{ businessId: string; itemId: string }>;
}

export async function POST(request: Request, context: RouteContext) {
  return safely(async () => {
    const actor = await requireAuthenticatedActor(request);
    const { businessId: rawBusinessId, itemId: rawItemId } = await context.params;
    const businessId = uuidSchema.parse(rawBusinessId);
    const itemId = uuidSchema.parse(rawItemId);
    const key = idempotencyKey(request);
    const body = consumptionSchema.parse(await parseJsonBody(request));
    const result = await recordStockConsumption(actor, {
      businessId,
      itemId,
      idempotencyKey: key,
      ...body,
    });
    return Response.json(result, { status: result.replayed ? 200 : 201 });
  });
}
