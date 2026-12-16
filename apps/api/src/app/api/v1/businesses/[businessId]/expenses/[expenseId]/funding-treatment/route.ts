import { z } from "zod";
import { requireAuthenticatedActor } from "@/lib/auth/supabase-request";
import { parseJsonBody, safely } from "@/lib/api/route-utils";
import { setExpenseFundingTreatment } from "@/lib/finance/expense-approvals";

const uuidSchema = z.string().uuid();
const requestSchema = z
  .object({
    fundingTreatment: z.enum([
      "company_funds",
      "personal_funds",
      "founder_loan",
      "capital_contribution",
    ]),
  })
  .strict();

interface RouteContext {
  params: Promise<{ businessId: string; expenseId: string }>;
}

export async function PATCH(request: Request, context: RouteContext) {
  return safely(async () => {
    const actor = await requireAuthenticatedActor(request);
    const { businessId: rawBusinessId, expenseId: rawExpenseId } =
      await context.params;
    const businessId = uuidSchema.parse(rawBusinessId);
    const expenseId = uuidSchema.parse(rawExpenseId);
    const body = requestSchema.parse(await parseJsonBody(request));
    const result = await setExpenseFundingTreatment(
      actor,
      businessId,
      expenseId,
      body.fundingTreatment,
    );
    return Response.json(result);
  });
}
