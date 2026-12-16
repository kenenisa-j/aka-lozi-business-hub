import { z } from "zod";
import { requireAuthenticatedActor } from "@/lib/auth/supabase-request";
import { parseJsonBody, safely } from "@/lib/api/route-utils";
import {
  createChartOfAccount,
  listChartOfAccounts,
} from "@/lib/finance/ledger";

const uuidSchema = z.string().uuid();
const accountSchema = z
  .object({
    accountCode: z.string().trim().min(1).max(32).regex(/^[A-Za-z0-9._-]+$/),
    name: z.string().trim().min(1).max(200),
    accountType: z.enum(["asset", "liability", "equity", "income", "expense"]),
    parentAccountId: z.string().uuid().nullable().optional(),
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
    const accounts = await listChartOfAccounts(actor, businessId);
    return Response.json({ accounts });
  });
}

export async function POST(request: Request, context: RouteContext) {
  return safely(async () => {
    const actor = await requireAuthenticatedActor(request);
    const { businessId: rawBusinessId } = await context.params;
    const businessId = uuidSchema.parse(rawBusinessId);
    const body = accountSchema.parse(await parseJsonBody(request));
    const account = await createChartOfAccount(actor, {
      businessId,
      accountCode: body.accountCode,
      name: body.name,
      accountType: body.accountType,
      parentAccountId: body.parentAccountId ?? null,
    });
    return Response.json({ account }, { status: 201 });
  });
}
