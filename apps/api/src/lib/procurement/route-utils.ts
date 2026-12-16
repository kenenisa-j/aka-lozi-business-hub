import { z } from "zod";
import { ApiError } from "@/lib/auth/supabase-request";

export const uuidSchema = z.string().uuid();

export const decimalSchema = z
  .string()
  .regex(/^\d{1,16}(?:\.\d{1,3})?$/, "Value must use up to 3 decimal places");

export const moneySchema = z
  .string()
  .regex(/^\d{1,16}(?:\.\d{1,2})?$/, "Amount must use up to 2 decimal places");

export function idempotencyKey(request: Request) {
  const key = request.headers.get("idempotency-key")?.trim() ?? "";
  if (!key || key.length > 200) {
    throw new ApiError(
      "Idempotency-Key is required and must be 200 characters or fewer",
      400,
    );
  }
  return key;
}
