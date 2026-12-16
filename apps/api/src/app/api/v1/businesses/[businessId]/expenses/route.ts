import { z } from "zod";
import { requireAuthenticatedActor } from "@/lib/auth/supabase-request";
import { parseJsonBody, safely } from "@/lib/api/route-utils";
import { createExpense, listExpenses } from "@/lib/finance/expense-management";

const uuidSchema = z.string().uuid();
const moneySchema = z
  .string()
  .regex(/^\d{1,16}(?:\.\d{1,2})?$/, "Amount must use up to 2 decimal places")
  .refine((val) => !/^0+(?:\.0+)?$/.test(val), "Amount must be greater than zero");

const createExpenseSchema = z
  .object({
    referenceNumber: z.string().trim().min(1).max(120),
    description: z.string().trim().min(1).max(2000),
    categoryId: uuidSchema,
    amount: moneySchema,
    expenseDate: z
      .string()
      .regex(/^\d{4}-\d{2}-\d{2}$/, "Expense date must use YYYY-MM-DD"),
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
    const rows = await listExpenses(actor, businessId);
    return Response.json({ expenses: rows });
  });
}

export async function POST(request: Request, context: RouteContext) {
  return safely(async () => {
    const actor = await requireAuthenticatedActor(request);
    const { businessId: rawBusinessId } = await context.params;
    const businessId = uuidSchema.parse(rawBusinessId);
    const body = createExpenseSchema.parse(await parseJsonBody(request));

    const expense = await createExpense(actor, {
      businessId,
      referenceNumber: body.referenceNumber,
      description: body.description,
      categoryId: body.categoryId,
      amount: body.amount,
      expenseDate: body.expenseDate,
    });
    return Response.json({ expense }, { status: 201 });
  });
}
