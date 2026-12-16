import { z } from "zod";
import { requireAuthenticatedActor } from "@/lib/auth/supabase-request";
import { safely } from "@/lib/api/route-utils";
import { getFounderFinanceTransaction } from "@/lib/finance/founder-finance";

const uuidSchema = z.string().uuid();

interface RouteContext {
  params: Promise<{ businessId: string; transactionId: string }>;
}

export async function GET(request: Request, context: RouteContext) {
  return safely(async () => {
    const actor = await requireAuthenticatedActor(request);
    const { businessId: rawBusinessId, transactionId: rawTransactionId } =
      await context.params;
    const businessId = uuidSchema.parse(rawBusinessId);
    const transactionId = uuidSchema.parse(rawTransactionId);
    const result = await getFounderFinanceTransaction(
      actor,
      businessId,
      transactionId,
    );
    return Response.json(result);
  });
}
