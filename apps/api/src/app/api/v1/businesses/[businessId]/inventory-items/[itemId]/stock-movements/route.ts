import { requireAuthenticatedActor } from "@/lib/auth/supabase-request";
import { safely } from "@/lib/api/route-utils";
import { listInventoryStockMovements } from "@/lib/procurement/inventory-management";
import { uuidSchema } from "@/lib/procurement/route-utils";

interface RouteContext {
  params: Promise<{ businessId: string; itemId: string }>;
}

export async function GET(request: Request, context: RouteContext) {
  return safely(async () => {
    const actor = await requireAuthenticatedActor(request);
    const { businessId: rawBusinessId, itemId: rawItemId } = await context.params;
    const businessId = uuidSchema.parse(rawBusinessId);
    const itemId = uuidSchema.parse(rawItemId);

    const url = new URL(request.url);
    const rawLimit = url.searchParams.get("limit");
    const rawOffset = url.searchParams.get("offset");
    const limit = rawLimit ? Number.parseInt(rawLimit, 10) : 20;
    const offset = rawOffset ? Number.parseInt(rawOffset, 10) : 0;

    if (!Number.isFinite(limit) || limit < 1 || limit > 100) {
      throw new Error("Conflict: limit must be an integer between 1 and 100");
    }
    if (!Number.isFinite(offset) || offset < 0) {
      throw new Error("Conflict: offset must be a non-negative integer");
    }

    const result = await listInventoryStockMovements(actor, businessId, itemId, {
      limit,
      offset,
    });
    return Response.json(result);
  });
}
