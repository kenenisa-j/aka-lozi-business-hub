import { z } from "zod";
import { requireAuthenticatedActor } from "@/lib/auth/supabase-request";
import { safely } from "@/lib/api/route-utils";
import { listFinancialAccountTransactions } from "@/lib/finance/expense-payments";

const uuidSchema = z.string().uuid();

interface RouteContext {
  params: Promise<{ businessId: string; accountId: string }>;
}

export async function GET(request: Request, context: RouteContext) {
  return safely(async () => {
    const actor = await requireAuthenticatedActor(request);
    const { businessId: rawBusinessId, accountId: rawAccountId } =
      await context.params;
    const businessId = uuidSchema.parse(rawBusinessId);
    const accountId = uuidSchema.parse(rawAccountId);
    const result = await listFinancialAccountTransactions(
      actor,
      businessId,
      accountId,
    );
    return Response.json({ transactions: result });
  });
}
