import { z } from "zod";
import { requireAuthenticatedActor } from "@/lib/auth/supabase-request";
import { parseJsonBody, safely } from "@/lib/api/route-utils";
import {
  listExpenseReimbursementReversals,
  reverseFounderReimbursementPayment,
} from "@/lib/finance/expense-reimbursements";

const uuidSchema = z.string().uuid();
const decimalSchema = z
  .string()
  .regex(/^\d{1,16}(?:\.\d{1,2})?$/, "Amount must use up to 2 decimal places");
const reversalSchema = z
  .object({
    amount: decimalSchema,
    reason: z.string().trim().min(1).max(4000),
  })
  .strict();

interface RouteContext {
  params: Promise<{ businessId: string; reimbursementPaymentId: string }>;
}

export async function GET(request: Request, context: RouteContext) {
  return safely(async () => {
    const actor = await requireAuthenticatedActor(request);
    const {
      businessId: rawBusinessId,
      reimbursementPaymentId: rawPaymentId,
    } = await context.params;
    const businessId = uuidSchema.parse(rawBusinessId);
    const reimbursementPaymentId = uuidSchema.parse(rawPaymentId);
    const reversals = await listExpenseReimbursementReversals(
      actor,
      businessId,
      reimbursementPaymentId,
    );
    return Response.json({ reversals });
  });
}

export async function POST(request: Request, context: RouteContext) {
  return safely(async () => {
    const actor = await requireAuthenticatedActor(request);
    const {
      businessId: rawBusinessId,
      reimbursementPaymentId: rawPaymentId,
    } = await context.params;
    const businessId = uuidSchema.parse(rawBusinessId);
    const reimbursementPaymentId = uuidSchema.parse(rawPaymentId);
    const idempotencyKey =
      request.headers.get("idempotency-key")?.trim() ?? "";
    if (!idempotencyKey || idempotencyKey.length > 200) {
      return Response.json(
        { error: "Idempotency-Key is required and must be 200 characters or fewer" },
        { status: 400 },
      );
    }

    const body = reversalSchema.parse(await parseJsonBody(request));
    const result = await reverseFounderReimbursementPayment(actor, {
      businessId,
      reimbursementPaymentId,
      amount: body.amount,
      reason: body.reason,
      idempotencyKey,
    });
    return Response.json(result, {
      status: result.idempotent ? 200 : 201,
    });
  });
}
