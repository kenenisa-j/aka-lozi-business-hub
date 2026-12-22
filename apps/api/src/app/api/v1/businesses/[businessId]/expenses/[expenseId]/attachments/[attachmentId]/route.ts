import { z } from "zod";
import { requireAuthenticatedActor } from "@/lib/auth/supabase-request";
import { safely } from "@/lib/api/route-utils";
import {
  getExpenseAttachment,
  removeExpenseAttachment,
} from "@/lib/finance/expense-attachments";

const uuidSchema = z.string().uuid();

interface RouteContext {
  params: Promise<{ businessId: string; expenseId: string; attachmentId: string }>;
}

async function readIds(context: RouteContext) {
  const params = await context.params;
  return {
    businessId: uuidSchema.parse(params.businessId),
    expenseId: uuidSchema.parse(params.expenseId),
    attachmentId: uuidSchema.parse(params.attachmentId),
  };
}

/** Returns the receipt with its photo as base64 (the app shows it as an image). */
export async function GET(request: Request, context: RouteContext) {
  return safely(async () => {
    const actor = await requireAuthenticatedActor(request);
    const { businessId, expenseId, attachmentId } = await readIds(context);
    const { data, ...meta } = await getExpenseAttachment(
      actor,
      businessId,
      expenseId,
      attachmentId,
    );
    return Response.json({
      attachment: { ...meta, dataBase64: Buffer.from(data).toString("base64") },
    });
  });
}

export async function DELETE(request: Request, context: RouteContext) {
  return safely(async () => {
    const actor = await requireAuthenticatedActor(request);
    const { businessId, expenseId, attachmentId } = await readIds(context);
    const result = await removeExpenseAttachment(actor, businessId, expenseId, attachmentId);
    return Response.json(result);
  });
}
