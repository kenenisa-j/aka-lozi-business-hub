import { z } from "zod";
import { requireAuthenticatedActor } from "@/lib/auth/supabase-request";
import { safely } from "@/lib/api/route-utils";
import { submitExpenseForApproval } from "@/lib/finance/expense-approvals";

const uuidSchema = z.string().uuid();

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
    const idempotencyKey = request.headers.get("idempotency-key")?.trim() || null;

    if (idempotencyKey && idempotencyKey.length > 200) {
      return Response.json(
        { error: "Idempotency-Key must be 200 characters or fewer" },
        { status: 400 },
      );
    }

    const result = await submitExpenseForApproval(
      actor,
      businessId,
      expenseId,
      idempotencyKey,
    );
    return Response.json(result, {
      status: result.idempotent ? 200 : 201,
    });
  });
}
