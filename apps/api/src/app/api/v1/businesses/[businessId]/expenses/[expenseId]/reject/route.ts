import { z } from "zod";
import { requireAuthenticatedActor } from "@/lib/auth/supabase-request";
import { parseJsonBody, safely } from "@/lib/api/route-utils";
import { decideExpenseApproval } from "@/lib/finance/expense-approvals";

const uuidSchema = z.string().uuid();
const decisionSchema = z
  .object({
    approvalRoundId: z.string().uuid(),
    expenseRevisionNumber: z.number().int().positive(),
    comment: z.string().trim().max(2000).optional(),
  })
  .strict();

interface RouteContext {
  params: Promise<{ businessId: string; expenseId: string }>;
}

export async function POST(request: Request, context: RouteContext) {
  return safely(async () => {
    const actor = await requireAuthenticatedActor(request);
    const { businessId: rawBusinessId, expenseId: rawExpenseId } =
      await context.params;
    const businessId = uuidSchema.parse(rawBusinessId);
    const expenseId = uuidSchema.parse(rawExpenseId);
    const body = decisionSchema.parse(await parseJsonBody(request));
    const result = await decideExpenseApproval(actor, {
      businessId,
      expenseId,
      approvalRoundId: body.approvalRoundId,
      expenseRevisionNumber: body.expenseRevisionNumber,
      decision: "rejected",
      comment: body.comment ?? null,
    });
    return Response.json(result);
  });
}
