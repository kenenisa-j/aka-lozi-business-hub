import { z } from "zod";
import { requireAuthenticatedActor } from "@/lib/auth/supabase-request";
import { parseJsonBody, safely } from "@/lib/api/route-utils";
import { getExpense, updateExpense } from "@/lib/finance/expense-management";

const uuidSchema = z.string().uuid();
const moneySchema = z
  .string()
  .regex(/^\d{1,16}(?:\.\d{1,2})?$/, "Amount must use up to 2 decimal places")
  .refine((val) => !/^0+(?:\.0+)?$/.test(val), "Amount must be greater than zero");

const updateExpenseSchema = z
  .object({
    referenceNumber: z.string().trim().min(1).max(120).optional(),
    description: z.string().trim().min(1).max(2000).optional(),
    categoryId: uuidSchema.optional(),
    amount: moneySchema.optional(),
    expenseDate: z
      .string()
      .regex(/^\d{4}-\d{2}-\d{2}$/, "Expense date must use YYYY-MM-DD")
      .optional(),
  })
  .strict()
  .refine(
    (val) =>
      val.referenceNumber !== undefined ||
      val.description !== undefined ||
      val.categoryId !== undefined ||
      val.amount !== undefined ||
      val.expenseDate !== undefined,
    "At least one field must be provided",
  );

interface RouteContext {
  params: Promise<{ businessId: string; expenseId: string }>;
}

export async function GET(request: Request, context: RouteContext) {
  return safely(async () => {
    const actor = await requireAuthenticatedActor(request);
    const { businessId: rawBusinessId, expenseId: rawExpenseId } =
      await context.params;
    const businessId = uuidSchema.parse(rawBusinessId);
    const expenseId = uuidSchema.parse(rawExpenseId);

    const expense = await getExpense(actor, businessId, expenseId);
    return Response.json({ expense });
  });
}

export async function PATCH(request: Request, context: RouteContext) {
  return safely(async () => {
    const actor = await requireAuthenticatedActor(request);
    const { businessId: rawBusinessId, expenseId: rawExpenseId } =
      await context.params;
    const businessId = uuidSchema.parse(rawBusinessId);
    const expenseId = uuidSchema.parse(rawExpenseId);
    const body = updateExpenseSchema.parse(await parseJsonBody(request));

    const expense = await updateExpense(actor, {
      businessId,
      expenseId,
      ...body,
    });
    return Response.json({ expense });
  });
}
