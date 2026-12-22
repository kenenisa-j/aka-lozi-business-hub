import { z } from "zod";
import { requireAuthenticatedActor } from "@/lib/auth/supabase-request";
import { parseJsonBody, safely } from "@/lib/api/route-utils";
import { listBatches, saveBatch } from "@/lib/production/production";

const uuid = z.string().uuid();
const bodySchema = z
  .object({
    clientBatchId: z.string().uuid(),
    productName: z.string().trim().min(1).max(120),
    productionDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
    notes: z.string().max(1000).nullish(),
    responsibleName: z.string().trim().min(1).max(120),
    complete: z.boolean(),
    materials: z.array(z.object({ inventoryItemId: z.string().uuid(), quantity: z.string().max(16) }).strict()).max(40),
    outputs: z
      .array(z.object({ productId: z.string().uuid(), containers: z.string().max(16), totalWeightKg: z.string().max(16) }).strict())
      .max(40),
    losses: z
      .array(
        z
          .object({
            lossType: z.string().max(40),
            inventoryItemId: z.string().uuid().nullish(),
            label: z.string().max(120).nullish(),
            quantity: z.string().max(16),
            unit: z.string().max(20).nullish(),
            reason: z.string().max(500),
            notes: z.string().max(500).nullish(),
          })
          .strict(),
      )
      .max(40),
  })
  .strict();

interface RouteContext {
  params: Promise<{ businessId: string }>;
}

export async function GET(request: Request, context: RouteContext) {
  return safely(async () => {
    const actor = await requireAuthenticatedActor(request);
    const businessId = uuid.parse((await context.params).businessId);
    const q = new URL(request.url).searchParams;
    return Response.json(
      await listBatches(actor, {
        businessId,
        q: q.get("q") ?? undefined,
        status: q.get("status") ?? undefined,
        from: q.get("from") ?? undefined,
        to: q.get("to") ?? undefined,
        productId: q.get("productId") ?? undefined,
        limit: Number(q.get("limit") ?? "50") || 50,
      }),
    );
  });
}

export async function POST(request: Request, context: RouteContext) {
  return safely(async () => {
    const actor = await requireAuthenticatedActor(request);
    const businessId = uuid.parse((await context.params).businessId);
    const body = bodySchema.parse(await parseJsonBody(request));
    const result = await saveBatch(actor, { businessId, ...body });
    return Response.json(result, { status: result.replayed ? 200 : 201 });
  });
}
