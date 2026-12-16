import { z } from "zod";
import { requireAuthenticatedActor } from "@/lib/auth/supabase-request";
import { parseJsonBody, safely } from "@/lib/api/route-utils";
import { requestFounderFinanceReversal } from "@/lib/finance/founder-finance";

const uuidSchema = z.string().uuid();
const reversalSchema = z
  .object({
    reason: z.string().trim().min(1).max(4000),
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
    const idempotencyKey = request.headers.get("idempotency-key")?.trim() ?? "";
    if (!idempotencyKey || idempotencyKey.length > 200) {
      return Response.json(
        { error: "Idempotency-Key is required and must be 200 characters or fewer" },
        { status: 400 },
      );
    }
    const body = reversalSchema.parse(await parseJsonBody(request));
    const result = await requestFounderFinanceReversal(actor, {
      businessId,
      transactionId,
      reason: body.reason,
      idempotencyKey,
    });
    return Response.json(result, {
      status: result.idempotent ? 200 : 201,
    });
  });
}
