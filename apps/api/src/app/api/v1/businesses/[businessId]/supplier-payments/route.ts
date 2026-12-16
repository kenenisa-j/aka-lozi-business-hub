import { z } from "zod";
import { requireAuthenticatedActor } from "@/lib/auth/supabase-request";
import { parseJsonBody, safely } from "@/lib/api/route-utils";
import {
  createSupplierPayment,
  listSupplierPayments,
} from "@/lib/procurement/procurement";
import {
  idempotencyKey,
  moneySchema,
  uuidSchema,
} from "@/lib/procurement/route-utils";

const paymentSchema = z
  .object({
    supplierId: uuidSchema,
    financialAccountId: uuidSchema,
    paymentDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
    paymentMethod: z.enum(["cash", "bank_transfer", "mobile_money", "other"]),
    amount: moneySchema,
    externalReference: z.string().trim().max(500).nullable().optional(),
    notes: z.string().trim().max(4000).nullable().optional(),
    allocations: z
      .array(
        z
          .object({ invoiceId: uuidSchema, amount: moneySchema })
          .strict(),
      )
      .min(1)
      .max(100),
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
    const supplierIdRaw = new URL(request.url).searchParams.get("supplierId");
    const supplierId = supplierIdRaw
      ? uuidSchema.parse(supplierIdRaw)
      : undefined;
    const payments = await listSupplierPayments(actor, businessId, supplierId);
    return Response.json({ payments });
  });
}

export async function POST(request: Request, context: RouteContext) {
  return safely(async () => {
    const actor = await requireAuthenticatedActor(request);
    const { businessId: rawBusinessId } = await context.params;
    const businessId = uuidSchema.parse(rawBusinessId);
    const body = paymentSchema.parse(await parseJsonBody(request));
    const result = await createSupplierPayment(actor, {
      businessId,
      supplierId: body.supplierId,
      financialAccountId: body.financialAccountId,
      paymentDate: body.paymentDate,
      paymentMethod: body.paymentMethod,
      amount: body.amount,
      externalReference: body.externalReference ?? null,
      notes: body.notes ?? null,
      allocations: body.allocations,
      idempotencyKey: idempotencyKey(request),
    });
    return Response.json(result, { status: result.idempotent ? 200 : 201 });
  });
}
