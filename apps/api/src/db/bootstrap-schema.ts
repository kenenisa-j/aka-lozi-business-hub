import { z } from "zod";

export const AKA_LOZI_SLUG = "aka-lozi";
export const AKA_LOZI_NAME = "AKA LOZI";
export const EQUAL_FOUNDER_SHARES = 1;

const founderInputSchema = z.object({
  userId: z.string().uuid("Each founder must have a valid Supabase Auth UUID"),
  fullName: z.string().trim().min(1, "Founder full name is required"),
  phone: z.string().trim().min(1).optional(),
});

export const bootstrapFoundersSchema = z
  .object({
    founders: z
      .tuple([founderInputSchema, founderInputSchema, founderInputSchema])
      .refine(
        (items) => new Set(items.map((f) => f.userId)).size === 3,
        "All three founders must have distinct Supabase Auth user IDs",
      ),
  })
  .strict();

export type BootstrapFoundersInput = z.infer<typeof bootstrapFoundersSchema>;
