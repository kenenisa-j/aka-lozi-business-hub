import { eq } from "drizzle-orm";
import { z } from "zod";
import { db } from "@/db";
import { businesses, businessSettings } from "@/db/schema";
import {
  requireBusinessPermission,
  writeAuditLog,
} from "@/lib/auth/authorization";
import { ApiError, jsonError, jsonOk, parseAuthJsonBody } from "@/lib/auth/http";
import { authenticateRequest } from "@/lib/auth/session";

const paramsSchema = z.object({
  businessId: z.string().uuid("Invalid businessId UUID"),
});

const updateSettingsSchema = z
  .object({
    name: z.string().trim().min(1).optional(),
    country: z.string().trim().min(1).optional(),
    timezone: z.string().trim().min(1).optional(),
  })
  .strict()
  .refine(
    (val) =>
      val.name !== undefined ||
      val.country !== undefined ||
      val.timezone !== undefined,
    "At least one field must be provided",
  );

export async function PATCH(
  request: Request,
  context: { params: Promise<{ businessId: string }> },
) {
  try {
    const { actor } = await authenticateRequest(request);
    const { businessId } = paramsSchema.parse(await context.params);

    await requireBusinessPermission(actor, businessId, "business.manage");

    const body = await parseAuthJsonBody(request);
    const input = updateSettingsSchema.parse(body);

    const updated = await db.transaction(async (tx) => {
      const [existingBiz] = await tx
        .select()
        .from(businesses)
        .where(eq(businesses.id, businessId))
        .limit(1);

      const [existingSettings] = await tx
        .select()
        .from(businessSettings)
        .where(eq(businessSettings.businessId, businessId))
        .limit(1);

      if (!existingBiz || !existingSettings) {
        throw new ApiError(404, "BUSINESS_NOT_FOUND", "Business not found");
      }

      if (input.name !== undefined) {
        await tx
          .update(businesses)
          .set({ name: input.name })
          .where(eq(businesses.id, businessId));
      }

      if (input.country !== undefined || input.timezone !== undefined) {
        await tx
          .update(businessSettings)
          .set({
            ...(input.country !== undefined ? { country: input.country } : {}),
            ...(input.timezone !== undefined
              ? { timezone: input.timezone }
              : {}),
          })
          .where(eq(businessSettings.businessId, businessId));
      }

      const [nextBiz] = await tx
        .select()
        .from(businesses)
        .where(eq(businesses.id, businessId))
        .limit(1);

      const [nextSettings] = await tx
        .select()
        .from(businessSettings)
        .where(eq(businessSettings.businessId, businessId))
        .limit(1);

      await writeAuditLog(
        actor,
        {
          businessId,
          action: "business.settings_updated",
          entityType: "business",
          entityId: businessId,
          oldValues: {
            name: existingBiz.name,
            country: existingSettings.country,
            timezone: existingSettings.timezone,
          },
          newValues: {
            name: nextBiz.name,
            country: nextSettings.country,
            timezone: nextSettings.timezone,
          },
        },
        tx,
      );

      return { business: nextBiz, settings: nextSettings };
    });

    return jsonOk(updated);
  } catch (error) {
    return jsonError(error);
  }
}
