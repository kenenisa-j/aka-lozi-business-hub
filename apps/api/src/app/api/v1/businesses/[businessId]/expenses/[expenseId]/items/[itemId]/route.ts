import { z } from "zod";
import { requireAuthenticatedActor } from "@/lib/auth/supabase-request";
import { parseJsonBody, safely } from "@/lib/api/route-utils";
import {
  deleteExpenseItem,
  updateExpenseItem,
} from "@/lib/finance/expense-management";

const uuidSchema = z.string().uuid();
const quantitySchema = z
  .string()
  .regex(/^\d{1,11}(?:\.\d{1,3})?$/, "Quantity must use up to 3 decimal places")
  .refine((val) => !/^0+(?:\.0+)?$/.test(val), "Quantity must be greater than zero");
const moneySchema = z
  .string()
  .regex(/^\d{1,16}(?:\.\d{1,2})?$/, "Unit cost must use up to 2 decimal places");

const updateItemSchema = z
  .object({
    description: z.string().trim().min(1).max(1000).optional(),
    quantity: quantitySchema.optional(),
    unitCost: moneySchema.optional(),
  })
  .strict()
  .refine(
    (val) =>
      val.description !== undefined ||
      val.quantity !== undefined ||
      val.unitCost !== undefined,
    "At least one field must be provided",
  );

interface RouteContext {
  params: Promise<{ businessId: string; expenseId: string; itemId: string }>;
}

export async function PATCH(request: Request, context: RouteContext) {
  return safely(async () => {
    const actor = await requireAuthenticatedActor(request);
    const {
      businessId: rawBusinessId,
      expenseId: rawExpenseId,
      itemId: rawItemId,
    } = await context.params;
    const businessId = uuidSchema.parse(rawBusinessId);
    const expenseId = uuidSchema.parse(rawExpenseId);
    const itemId = uuidSchema.parse(rawItemId);
    const body = updateItemSchema.parse(await parseJsonBody(request));

    const item = await updateExpenseItem(actor, {
      businessId,
      expenseId,
      itemId,
      ...body,
    });
    return Response.json({ item });
  });
}

export async function DELETE(request: Request, context: RouteContext) {
  return safely(async () => {
    const actor = await requireAuthenticatedActor(request);
    const {
      businessId: rawBusinessId,
      expenseId: rawExpenseId,
      itemId: rawItemId,
    } = await context.params;
    const businessId = uuidSchema.parse(rawBusinessId);
    const expenseId = uuidSchema.parse(rawExpenseId);
    const itemId = uuidSchema.parse(rawItemId);

    const result = await deleteExpenseItem(actor, businessId, expenseId, itemId);
    return Response.json(result);
  });
}
