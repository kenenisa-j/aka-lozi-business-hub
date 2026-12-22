import { z } from "zod";
import { requireAuthenticatedActor } from "@/lib/auth/supabase-request";
import { parseJsonBody, safely } from "@/lib/api/route-utils";
import {
  addExpenseAttachment,
  EXPENSE_ATTACHMENT_CONTENT_TYPES,
  EXPENSE_ATTACHMENT_MAX_BYTES,
  listExpenseAttachments,
} from "@/lib/finance/expense-attachments";

const uuidSchema = z.string().uuid();

// base64 of at most 1.25 MiB of bytes.
const MAX_BASE64_LENGTH = Math.ceil(EXPENSE_ATTACHMENT_MAX_BYTES / 3) * 4;

const uploadSchema = z
  .object({
    clientUploadId: uuidSchema,
    fileName: z.string().trim().min(1).max(200),
    contentType: z.enum(EXPENSE_ATTACHMENT_CONTENT_TYPES),
    dataBase64: z
      .string()
      .min(4)
      .max(MAX_BASE64_LENGTH)
      .regex(/^[A-Za-z0-9+/]+={0,2}$/, "dataBase64 must be base64"),
  })
  .strict();

interface RouteContext {
  params: Promise<{ businessId: string; expenseId: string }>;
}

export async function GET(request: Request, context: RouteContext) {
  return safely(async () => {
    const actor = await requireAuthenticatedActor(request);
    const params = await context.params;
    const businessId = uuidSchema.parse(params.businessId);
    const expenseId = uuidSchema.parse(params.expenseId);
    const attachments = await listExpenseAttachments(actor, businessId, expenseId);
    return Response.json({ attachments });
  });
}

export async function POST(request: Request, context: RouteContext) {
  return safely(async () => {
    const actor = await requireAuthenticatedActor(request);
    const params = await context.params;
    const businessId = uuidSchema.parse(params.businessId);
    const expenseId = uuidSchema.parse(params.expenseId);
    const body = uploadSchema.parse(await parseJsonBody(request));

    const result = await addExpenseAttachment(actor, {
      businessId,
      expenseId,
      clientUploadId: body.clientUploadId,
      fileName: body.fileName,
      contentType: body.contentType,
      data: Buffer.from(body.dataBase64, "base64"),
    });
    return Response.json(result, { status: result.idempotent ? 200 : 201 });
  });
}
