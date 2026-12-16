import { z } from "zod";
import { requireAuthenticatedActor } from "@/lib/auth/supabase-request";
import { parseJsonBody, safely } from "@/lib/api/route-utils";
import {
  createFounderFinanceTransaction,
  listFounderFinanceTransactions,
} from "@/lib/finance/founder-finance";

const uuidSchema = z.string().uuid();
const decimalSchema = z
  .string()
  .regex(/^\d{1,16}(?:\.\d{1,2})?$/, "Amount must use up to 2 decimal places");
const transactionTypes = [
  "capital_contribution",
  "additional_capital_investment",
  "founder_loan",
  "business_loan_received",
  "business_loan_repayment",
  "founder_loan_repayment",
  "founder_advance",
  "founder_advance_repayment",
  "founder_withdrawal",
  "profit_distribution",
  "founder_salary_accrual",
  "founder_salary_payment",
] as const;
const transactionSchema = z
  .object({
    transactionType: z.enum(transactionTypes),
    founderUserId: uuidSchema.nullable().optional(),
    relatedTransactionId: uuidSchema.nullable().optional(),
    financialAccountId: uuidSchema.nullable().optional(),
    amount: decimalSchema,
    transactionDate: z
      .string()
      .regex(/^\d{4}-\d{2}-\d{2}$/, "Date must use YYYY-MM-DD"),
    description: z.string().trim().min(1).max(4000),
    counterparty: z.string().trim().max(500).nullable().optional(),
    paymentMethod: z
      .enum(["cash", "bank_transfer", "mobile_money", "other"])
      .nullable()
      .optional(),
    externalReference: z.string().trim().max(500).nullable().optional(),
    notes: z.string().trim().max(4000).nullable().optional(),
  })
  .strict();

interface RouteContext {
  params: Promise<{ businessId: string }>;
}

export async function POST(request: Request, context: RouteContext) {
  return safely(async () => {
    const actor = await requireAuthenticatedActor(request);
    const { businessId: rawBusinessId } = await context.params;
    const businessId = uuidSchema.parse(rawBusinessId);
    const idempotencyKey = request.headers.get("idempotency-key")?.trim() ?? "";
    if (!idempotencyKey || idempotencyKey.length > 200) {
      return Response.json(
        { error: "Idempotency-Key is required and must be 200 characters or fewer" },
        { status: 400 },
      );
    }
    const body = transactionSchema.parse(await parseJsonBody(request));
    const result = await createFounderFinanceTransaction(actor, {
      businessId,
      transactionType: body.transactionType,
      founderUserId: body.founderUserId ?? null,
      relatedTransactionId: body.relatedTransactionId ?? null,
      financialAccountId: body.financialAccountId ?? null,
      amount: body.amount,
      transactionDate: body.transactionDate,
      description: body.description,
      counterparty: body.counterparty ?? null,
      paymentMethod: body.paymentMethod ?? null,
      externalReference: body.externalReference ?? null,
      notes: body.notes ?? null,
      idempotencyKey,
    });
    return Response.json(result, {
      status: result.idempotent ? 200 : 201,
    });
  });
}

export async function GET(request: Request, context: RouteContext) {
  return safely(async () => {
    const actor = await requireAuthenticatedActor(request);
    const { businessId: rawBusinessId } = await context.params;
    const businessId = uuidSchema.parse(rawBusinessId);
    const params = new URL(request.url).searchParams;
    const filters = z
      .object({
        status: z
          .enum(["pending_approval", "rejected", "posted", "reversed"])
          .optional(),
        founderUserId: uuidSchema.optional(),
        transactionType: z.enum(transactionTypes).or(z.literal("reversal")).optional(),
        limit: z.coerce.number().int().min(1).max(100).optional(),
      })
      .parse({
        status: params.get("status") ?? undefined,
        founderUserId: params.get("founderUserId") ?? undefined,
        transactionType: params.get("transactionType") ?? undefined,
        limit: params.get("limit") ?? undefined,
      });
    const transactions = await listFounderFinanceTransactions(actor, {
      businessId,
      ...filters,
    });
    return Response.json({ transactions });
  });
}
