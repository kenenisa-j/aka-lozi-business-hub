import { z } from "zod";
import { requireAuthenticatedActor } from "@/lib/auth/supabase-request";
import { parseJsonBody, safely } from "@/lib/api/route-utils";
import {
  ANNOUNCEMENT_PRIORITIES,
  getAnnouncement,
  updateAnnouncement,
} from "@/lib/communication/communication";

const uuidSchema = z.string().uuid();

const updateSchema = z
  .object({
    title: z.string().trim().min(1).max(200).optional(),
    body: z.string().trim().min(1).max(10000).optional(),
    priority: z.enum(ANNOUNCEMENT_PRIORITIES).optional(),
    archived: z.boolean().optional(),
  })
  .strict()
  .refine((value) => Object.keys(value).length > 0, "Nothing to change");

interface RouteContext {
  params: Promise<{ businessId: string; announcementId: string }>;
}

export async function GET(request: Request, context: RouteContext) {
  return safely(async () => {
    const actor = await requireAuthenticatedActor(request);
    const params = await context.params;
    return Response.json(
      await getAnnouncement(
        actor,
        uuidSchema.parse(params.businessId),
        uuidSchema.parse(params.announcementId),
      ),
    );
  });
}

export async function PATCH(request: Request, context: RouteContext) {
  return safely(async () => {
    const actor = await requireAuthenticatedActor(request);
    const params = await context.params;
    const body = updateSchema.parse(await parseJsonBody(request));
    return Response.json(
      await updateAnnouncement(actor, {
        businessId: uuidSchema.parse(params.businessId),
        announcementId: uuidSchema.parse(params.announcementId),
        ...body,
      }),
    );
  });
}
