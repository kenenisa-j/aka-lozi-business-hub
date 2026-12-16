import { z } from "zod";
import { requireAuthenticatedActor } from "@/lib/auth/supabase-request";
import { parseJsonBody, safely } from "@/lib/api/route-utils";
import {
  createFounderReimbursementPayment,
  listExpenseReimbursementPayments,
} from "@/lib/finance/expense-reimbursements";
import { listReimbursements } from "@/lib/finance/expense-payments";

const uuidSchema = z.string().uuid();
const decimalSchema = z
  .string()
  .regex(/^\d{1,16}(?:\.\d{1,2})?$/, "Amount must use up to 2 decimal places");
const paymentSchema = z
  .object({
    expenseId: z.string().uuid(),
    founderUserId: z.string().uuid(),
    financialAccountId: z.string().uuid(),
    paymentMethod: z.enum(["cash", "bank_transfer", "mobile_money", "other"]),
    amount: decimalSchema,
    paymentDate: z
      .string()
      .regex(/^\d{4}-\d{2}-\d{2}$/, "Payment date must use YYYY-MM-DD"),
    externalReference: z.string().trim().max(500).nullable().optional(),
    notes: z.string().trim().max(4000).nullable().optional(),
  })
  .strict();

interface RouteContext {
  params: Promise<{ businessId: string }>;
}

export async function GET(request: Request, context: RouteContext) {
  return safely(async () => {
    const actor = await requireAuthenticatedActor(request);
    const { businessId: rawBusinessId } = await context.params;
    const businessId = uuidSchema.parse(rawBusinessId);
    const [result, payments] = await Promise.all([
      listReimbursements(actor, businessId),
      listExpenseReimbursementPayments(actor, businessId),
    ]);
    return Response.json({ reimbursements: result, payments });
  });
}

export async function POST(request: Request, context: RouteContext) {
  return safely(async () => {
    const actor = await requireAuthenticatedActor(request);
    const { businessId: rawBusinessId } = await context.params;
    const businessId = uuidSchema.parse(rawBusinessId);
    const idempotencyKey =
      request.headers.get("idempotency-key")?.trim() ?? "";
    if (!idempotencyKey || idempotencyKey.length > 200) {
      return Response.json(
        { error: "Idempotency-Key is required and must be 200 characters or fewer" },
        { status: 400 },
      );
    }

    const body = paymentSchema.parse(await parseJsonBody(request));
    const result = await createFounderReimbursementPayment(actor, {
      businessId,
      expenseId: body.expenseId,
      founderUserId: body.founderUserId,
      financialAccountId: body.financialAccountId,
      paymentMethod: body.paymentMethod,
      amount: body.amount,
      paymentDate: body.paymentDate,
      externalReference: body.externalReference ?? null,
      notes: body.notes ?? null,
      idempotencyKey,
    });
    return Response.json(result, {
      status: result.idempotent ? 200 : 201,
    });
  });
}
