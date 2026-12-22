import { z } from "zod";
import { requireAuthenticatedActor } from "@/lib/auth/supabase-request";
import { parseJsonBody, safely } from "@/lib/api/route-utils";
import {
  ANNOUNCEMENT_PRIORITIES,
  listAnnouncements,
  publishAnnouncement,
} from "@/lib/communication/communication";

const uuidSchema = z.string().uuid();

const publishSchema = z
  .object({
    clientRequestId: uuidSchema,
    title: z.string().trim().min(1).max(200),
    body: z.string().trim().min(1).max(10000),
    priority: z.enum(ANNOUNCEMENT_PRIORITIES).default("normal"),
  })
  .strict();

interface RouteContext {
  params: Promise<{ businessId: string }>;
}

export async function GET(request: Request, context: RouteContext) {
  return safely(async () => {
    const actor = await requireAuthenticatedActor(request);
    const businessId = uuidSchema.parse((await context.params).businessId);
    return Response.json(await listAnnouncements(actor, businessId));
  });
}

export async function POST(request: Request, context: RouteContext) {
  return safely(async () => {
    const actor = await requireAuthenticatedActor(request);
    const businessId = uuidSchema.parse((await context.params).businessId);
    const body = publishSchema.parse(await parseJsonBody(request));
    const result = await publishAnnouncement(actor, { businessId, ...body });
    return Response.json(result, { status: result.idempotent ? 200 : 201 });
  });
}
