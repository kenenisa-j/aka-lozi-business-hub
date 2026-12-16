import { z } from "zod";
import { requireAuthenticatedActor } from "@/lib/auth/supabase-request";
import { parseJsonBody, safely } from "@/lib/api/route-utils";
import { FINANCIAL_ACCOUNT_TYPES } from "@/lib/finance/constants";
import {
  createFinancialAccount,
  listFinancialAccounts,
} from "@/lib/finance/expense-management";

const uuidSchema = z.string().uuid();
const moneySchema = z
  .string()
  .regex(/^\d{1,16}(?:\.\d{1,2})?$/, "Opening balance must use up to 2 decimal places");

const createAccountSchema = z
  .object({
    name: z.string().trim().min(1).max(200),
    accountType: z.enum(FINANCIAL_ACCOUNT_TYPES),
    openingBalance: moneySchema.optional().default("0.00"),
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
    const accounts = await listFinancialAccounts(actor, businessId);
    return Response.json({ accounts });
  });
}

export async function POST(request: Request, context: RouteContext) {
  return safely(async () => {
    const actor = await requireAuthenticatedActor(request);
    const { businessId: rawBusinessId } = await context.params;
    const businessId = uuidSchema.parse(rawBusinessId);
    const body = createAccountSchema.parse(await parseJsonBody(request));

    const account = await createFinancialAccount(actor, {
      businessId,
      name: body.name,
      accountType: body.accountType,
      openingBalance: body.openingBalance,
      ledgerAccountId: body.ledgerAccountId ?? null,
    });
    return Response.json({ account }, { status: 201 });
  });
}
