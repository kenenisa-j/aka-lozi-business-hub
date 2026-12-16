import { ApiError } from "../auth/supabase-request.ts";
import {
  bootstrapFoundersSchema,
  type BootstrapFoundersInput,
} from "../../db/bootstrap-schema.ts";

const FOUNDER_NAMES = [
  "Kenenisa Jaleto",
  "Abdurahman Kero",
  "Abdisa",
] as const;

export function getConfiguredFounderInput(
  configuredIds = process.env.AKA_LOZI_FOUNDER_USER_IDS,
): BootstrapFoundersInput {
  if (!configuredIds?.trim()) {
    throw new ApiError("Business onboarding is not configured", 503);
  }

  const ids = configuredIds.split(",").map((id) => id.trim());
  if (ids.length !== FOUNDER_NAMES.length) {
    throw new ApiError("Business onboarding is not configured correctly", 503);
  }

  const result = bootstrapFoundersSchema.safeParse({
    founders: ids.map((userId, index) => ({
      userId,
      fullName: FOUNDER_NAMES[index],
    })),
  });
  if (!result.success) {
    throw new ApiError("Business onboarding is not configured correctly", 503);
  }

  return result.data;
}

export function assertConfiguredFounder(
  actorUserId: string,
  founderInput: BootstrapFoundersInput,
): void {
  if (!founderInput.founders.some((founder) => founder.userId === actorUserId)) {
    throw new ApiError(
      "Only a configured founding partner can start onboarding",
      403,
    );
  }
}
