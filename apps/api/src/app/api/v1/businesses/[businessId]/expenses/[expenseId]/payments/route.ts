import { z } from "zod";
import { requireAuthenticatedActor } from "@/lib/auth/supabase-request";
import { parseJsonBody, safely } from "@/lib/api/route-utils";
import {
  createExpensePayment,
  listExpensePayments,
} from "@/lib/finance/expense-payments";

const uuidSchema = z.string().uuid();
const decimalSchema = z
  .string()
  .regex(/^\d{1,16}(?:\.\d{1,2})?$/, "Amount must use up to 2 decimal places");
const paymentSchema = z
  .object({
    financialAccountId: z.string().uuid().nullable().optional(),
    paymentSource: z.enum(["company_account", "personal_funds"]),
    paymentMethod: z.enum(["cash", "bank_transfer", "mobile_money", "other"]),
    amount: decimalSchema,
    externalReference: z.string().trim().max(500).nullable().optional(),
    paymentDate: z
      .string()
      .regex(/^\d{4}-\d{2}-\d{2}$/, "Payment date must use YYYY-MM-DD"),
    notes: z.string().trim().max(4000).nullable().optional(),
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
    const idempotencyKey =
      request.headers.get("idempotency-key")?.trim() ?? "";
    if (!idempotencyKey || idempotencyKey.length > 200) {
      return Response.json(
        { error: "Idempotency-Key is required and must be 200 characters or fewer" },
        { status: 400 },
      );
    }

    const body = paymentSchema.parse(await parseJsonBody(request));
    const result = await createExpensePayment(actor, {
      businessId,
      expenseId,
      financialAccountId: body.financialAccountId ?? null,
      paymentSource: body.paymentSource,
      paymentMethod: body.paymentMethod,
      amount: body.amount,
      externalReference: body.externalReference ?? null,
      paymentDate: body.paymentDate,
      notes: body.notes ?? null,
      idempotencyKey,
    });
    return Response.json(result, {
      status: result.idempotent ? 200 : 201,
    });
  });
}

export async function GET(request: Request, context: RouteContext) {
  return safely(async () => {
    const actor = await requireAuthenticatedActor(request);
    const { businessId: rawBusinessId, expenseId: rawExpenseId } =
      await context.params;
    const businessId = uuidSchema.parse(rawBusinessId);
    const expenseId = uuidSchema.parse(rawExpenseId);
    const result = await listExpensePayments(actor, businessId, expenseId);
    return Response.json({ payments: result });
  });
}
