import { z } from "zod";
import { requireAuthenticatedActor } from "@/lib/auth/supabase-request";
import { parseJsonBody, safely } from "@/lib/api/route-utils";
import { listSales, postPendingCosts, recordSale } from "@/lib/sales/sales";

const uuidSchema = z.string().uuid();
const saleSchema = z
  .object({
    clientSaleId: z.string().uuid(),
    paymentMethod: z.enum(["cash", "bank_transfer", "mobile_money"]),
    soldAt: z.string().datetime({ offset: true }),
    lines: z
      .array(
        z
          .object({
            productId: z.string().uuid(),
            quantity: z.string().trim().min(1).max(14),
            unitPrice: z.string().trim().min(1).max(16),
          })
          .strict(),
      )
      .min(1)
      .max(30),
  })
  .strict();

interface RouteContext {
  params: Promise<{ businessId: string }>;
}

export async function GET(request: Request, context: RouteContext) {
  return safely(async () => {
    const actor = await requireAuthenticatedActor(request);
    const businessId = uuidSchema.parse((await context.params).businessId);
    const url = new URL(request.url);
    const limit = Number(url.searchParams.get("limit") ?? "50");
    const before = url.searchParams.get("before") ?? undefined;
    return Response.json(
      await listSales(actor, {
        businessId,
        limit: Number.isFinite(limit) ? limit : 50,
        before,
      }),
    );
  });
}

export async function POST(request: Request, context: RouteContext) {
  return safely(async () => {
    const actor = await requireAuthenticatedActor(request);
    const businessId = uuidSchema.parse((await context.params).businessId);
    const body = saleSchema.parse(await parseJsonBody(request));
    const result = await recordSale(actor, { businessId, ...body });
    // If a cost became known meanwhile, post the waiting costs. Never fails the sale.
    try {
      await postPendingCosts(actor, businessId, { trusted: true });
    } catch {
      /* the sale is already saved; a founder can post waiting costs later */
    }
    return Response.json(result, { status: result.replayed ? 200 : 201 });
  });
}
