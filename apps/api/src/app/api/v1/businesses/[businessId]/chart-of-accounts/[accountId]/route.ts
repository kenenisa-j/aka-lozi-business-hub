import { z } from "zod";
import { requireAuthenticatedActor } from "@/lib/auth/supabase-request";
import { parseJsonBody, safely } from "@/lib/api/route-utils";
import { updateChartOfAccount } from "@/lib/finance/ledger";

const uuidSchema = z.string().uuid();
const updateSchema = z
  .object({
    name: z.string().trim().min(1).max(200).optional(),
    isActive: z.boolean().optional(),
  })
  .strict()
  .refine(
    (value) => value.name !== undefined || value.isActive !== undefined,
    "Provide a name or active state to update",
  );

interface RouteContext {
  params: Promise<{ businessId: string; accountId: string }>;
}

export async function PATCH(request: Request, context: RouteContext) {
  return safely(async () => {
    const actor = await requireAuthenticatedActor(request);
    const { businessId: rawBusinessId, accountId: rawAccountId } =
      await context.params;
    const businessId = uuidSchema.parse(rawBusinessId);
    const accountId = uuidSchema.parse(rawAccountId);
    const body = updateSchema.parse(await parseJsonBody(request));
    const account = await updateChartOfAccount(actor, {
      businessId,
      accountId,
      ...body,
    });
    return Response.json({ account });
  });
}
