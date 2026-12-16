import { z } from "zod";
import { requireAuthenticatedActor } from "@/lib/auth/supabase-request";
import { parseJsonBody, safely } from "@/lib/api/route-utils";
import {
  createExpenseItem,
  listExpenseItems,
} from "@/lib/finance/expense-management";

const uuidSchema = z.string().uuid();
const quantitySchema = z
  .string()
  .regex(/^\d{1,11}(?:\.\d{1,3})?$/, "Quantity must use up to 3 decimal places")
  .refine((val) => !/^0+(?:\.0+)?$/.test(val), "Quantity must be greater than zero");
const moneySchema = z
  .string()
  .regex(/^\d{1,16}(?:\.\d{1,2})?$/, "Unit cost must use up to 2 decimal places");

const createItemSchema = z
  .object({
    description: z.string().trim().min(1).max(1000),
    quantity: quantitySchema,
    unitCost: moneySchema,
  })
  .strict();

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

    const items = await listExpenseItems(actor, businessId, expenseId);
    return Response.json({ items });
  });
}

export async function POST(request: Request, context: RouteContext) {
  return safely(async () => {
    const actor = await requireAuthenticatedActor(request);
    const { businessId: rawBusinessId, expenseId: rawExpenseId } =
      await context.params;
    const businessId = uuidSchema.parse(rawBusinessId);
    const expenseId = uuidSchema.parse(rawExpenseId);
    const body = createItemSchema.parse(await parseJsonBody(request));

    const item = await createExpenseItem(actor, {
      businessId,
      expenseId,
      description: body.description,
      quantity: body.quantity,
      unitCost: body.unitCost,
    });
    return Response.json({ item }, { status: 201 });
  });
}
