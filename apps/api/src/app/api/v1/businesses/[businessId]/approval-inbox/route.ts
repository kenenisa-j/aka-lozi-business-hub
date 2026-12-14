import { z } from "zod";
import { requireAuthenticatedActor } from "@/lib/auth/supabase-request";
import { safely } from "@/lib/api/route-utils";
import { getExpenseApprovalInbox } from "@/lib/finance/expense-approvals";

const uuidSchema = z.string().uuid();

interface RouteContext {
  params: Promise<{ businessId: string }>;
}

export async function GET(request: Request, context: RouteContext) {
  return safely(async () => {
    const actor = await requireAuthenticatedActor(request);
    const { businessId: rawBusinessId } = await context.params;
    const businessId = uuidSchema.parse(rawBusinessId);
    const result = await getExpenseApprovalInbox(actor, businessId);
    return Response.json({ approvals: result });
  });
}
