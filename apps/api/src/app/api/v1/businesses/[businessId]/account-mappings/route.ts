import { z } from "zod";
import { requireAuthenticatedActor } from "@/lib/auth/supabase-request";
import { parseJsonBody, safely } from "@/lib/api/route-utils";
import {
  listLedgerMappings,
  setLedgerAccountMapping,
} from "@/lib/finance/ledger";

const uuidSchema = z.string().uuid();
const mappingSchema = z
  .object({
    sourceType: z.enum(["financial_account", "expense_category"]),
    sourceId: z.string().uuid(),
    ledgerAccountId: z.string().uuid(),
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
    const mappings = await listLedgerMappings(actor, businessId);
    return Response.json({ mappings });
  });
}

export async function PUT(request: Request, context: RouteContext) {
  return safely(async () => {
    const actor = await requireAuthenticatedActor(request);
    const { businessId: rawBusinessId } = await context.params;
    const businessId = uuidSchema.parse(rawBusinessId);
    const body = mappingSchema.parse(await parseJsonBody(request));
    const mapping = await setLedgerAccountMapping(actor, {
      businessId,
      sourceType: body.sourceType,
      sourceId: body.sourceId,
      ledgerAccountId: body.ledgerAccountId,
    });
    return Response.json({ mapping });
  });
}
