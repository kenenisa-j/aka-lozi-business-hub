import { z } from "zod";
import { requireAuthenticatedActor } from "@/lib/auth/supabase-request";
import { parseJsonBody, safely } from "@/lib/api/route-utils";
import {
  createExpenseCategory,
  listExpenseCategories,
} from "@/lib/finance/expense-management";

const uuidSchema = z.string().uuid();

const createCategorySchema = z
  .object({
    name: z.string().trim().min(1).max(200),
    description: z.string().trim().max(1000).nullable().optional(),
    ledgerAccountId: uuidSchema.nullable().optional(),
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
    const categories = await listExpenseCategories(actor, businessId);
    return Response.json({ categories });
  });
}

export async function POST(request: Request, context: RouteContext) {
  return safely(async () => {
    const actor = await requireAuthenticatedActor(request);
    const { businessId: rawBusinessId } = await context.params;
    const businessId = uuidSchema.parse(rawBusinessId);
    const body = createCategorySchema.parse(await parseJsonBody(request));

    const category = await createExpenseCategory(actor, {
      businessId,
      name: body.name,
      description: body.description ?? null,
      ledgerAccountId: body.ledgerAccountId ?? null,
    });
    return Response.json({ category }, { status: 201 });
  });
}
