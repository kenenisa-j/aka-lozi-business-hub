import { z } from "zod";
import { requireAuthenticatedActor } from "@/lib/auth/supabase-request";
import { safely } from "@/lib/api/route-utils";
import { getExpenseApprovalHistory } from "@/lib/finance/expense-approvals";

const uuidSchema = z.string().uuid();

interface RouteContext {
  params: Promise<{ businessId: string; expenseId: string }>;
}

export async function GET(request: Request, context: RouteContext) {
  return safely(async () => {
    const actor = await requireAuthenticatedActor(request);
    const { businessId: rawBusinessId, expenseId: rawExpenseId } =
      await context.params;
    const businessId = uuidSchema.parse(rawBusinessId);
    const expenseId = uuidSchema.parse(rawExpenseId);
    const result = await getExpenseApprovalHistory(
      actor,
      businessId,
      expenseId,
    );
    return Response.json({ approvalRounds: result });
  });
}
