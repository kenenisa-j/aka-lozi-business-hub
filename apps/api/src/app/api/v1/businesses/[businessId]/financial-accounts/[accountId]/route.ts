import { z } from "zod";
import { requireAuthenticatedActor } from "@/lib/auth/supabase-request";
import { parseJsonBody, safely } from "@/lib/api/route-utils";
import {
  getFinancialAccount,
  updateFinancialAccount,
} from "@/lib/finance/expense-management";

const uuidSchema = z.string().uuid();

const updateAccountSchema = z
  .object({
    name: z.string().trim().min(1).max(200).optional(),
    isActive: z.boolean().optional(),
    ledgerAccountId: uuidSchema.nullable().optional(),
  })
  .strict()
  .refine(
    (val) =>
      val.name !== undefined ||
      val.isActive !== undefined ||
      val.ledgerAccountId !== undefined,
    "At least one field must be provided",
  );

interface RouteContext {
  params: Promise<{ businessId: string; accountId: string }>;
}

export async function GET(request: Request, context: RouteContext) {
  return safely(async () => {
    const actor = await requireAuthenticatedActor(request);
    const { businessId: rawBusinessId, accountId: rawAccountId } =
      await context.params;
    const businessId = uuidSchema.parse(rawBusinessId);
    const accountId = uuidSchema.parse(rawAccountId);

    const account = await getFinancialAccount(actor, businessId, accountId);
    return Response.json({ account });
  });
}

export async function PATCH(request: Request, context: RouteContext) {
  return safely(async () => {
    const actor = await requireAuthenticatedActor(request);
    const { businessId: rawBusinessId, accountId: rawAccountId } =
      await context.params;
    const businessId = uuidSchema.parse(rawBusinessId);
    const accountId = uuidSchema.parse(rawAccountId);
    const body = updateAccountSchema.parse(await parseJsonBody(request));

    const account = await updateFinancialAccount(actor, {
      businessId,
      accountId,
      ...body,
    });
    return Response.json({ account });
  });
}
