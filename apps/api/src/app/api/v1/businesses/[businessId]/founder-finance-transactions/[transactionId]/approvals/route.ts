import { z } from "zod";
import { requireAuthenticatedActor } from "@/lib/auth/supabase-request";
import { parseJsonBody, safely } from "@/lib/api/route-utils";
import { decideFounderFinanceApproval } from "@/lib/finance/founder-finance";

const uuidSchema = z.string().uuid();
const decisionSchema = z
  .object({
    decision: z.enum(["approved", "rejected"]),
    comment: z.string().trim().max(4000).nullable().optional(),
  })
  .strict();

interface RouteContext {
  params: Promise<{ businessId: string; transactionId: string }>;
}

export async function POST(request: Request, context: RouteContext) {
  return safely(async () => {
    const actor = await requireAuthenticatedActor(request);
    const { businessId: rawBusinessId, transactionId: rawTransactionId } =
      await context.params;
    const businessId = uuidSchema.parse(rawBusinessId);
    const transactionId = uuidSchema.parse(rawTransactionId);
    const body = decisionSchema.parse(await parseJsonBody(request));
    const result = await decideFounderFinanceApproval(actor, {
      businessId,
      transactionId,
      decision: body.decision,
      comment: body.comment ?? null,
    });
    return Response.json(result);
  });
}
