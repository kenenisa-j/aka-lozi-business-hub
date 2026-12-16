import { z } from "zod";
import { requireAuthenticatedActor } from "@/lib/auth/supabase-request";
import { parseJsonBody, safely } from "@/lib/api/route-utils";
import { updateExpenseCategory } from "@/lib/finance/expense-management";

const uuidSchema = z.string().uuid();

const updateCategorySchema = z
  .object({
    name: z.string().trim().min(1).max(200).optional(),
    description: z.string().trim().max(1000).nullable().optional(),
    isActive: z.boolean().optional(),
    ledgerAccountId: uuidSchema.nullable().optional(),
  })
  .strict()
  .refine(
    (val) =>
      val.name !== undefined ||
      val.description !== undefined ||
      val.isActive !== undefined ||
      val.ledgerAccountId !== undefined,
    "At least one field must be provided",
  );

interface RouteContext {
  params: Promise<{ businessId: string; categoryId: string }>;
}

export async function PATCH(request: Request, context: RouteContext) {
  return safely(async () => {
    const actor = await requireAuthenticatedActor(request);
    const { businessId: rawBusinessId, categoryId: rawCategoryId } =
      await context.params;
    const businessId = uuidSchema.parse(rawBusinessId);
    const categoryId = uuidSchema.parse(rawCategoryId);
    const body = updateCategorySchema.parse(await parseJsonBody(request));

    const category = await updateExpenseCategory(actor, {
      businessId,
      categoryId,
      ...body,
    });
    return Response.json({ category });
  });
}
