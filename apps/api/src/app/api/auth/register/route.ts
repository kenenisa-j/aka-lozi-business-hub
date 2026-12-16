import { z } from "zod";
import { jsonError, jsonOk, parseAuthJsonBody } from "@/lib/auth/http";
import { ensureUserProfile } from "@/lib/auth/session";
import { signUpWithPassword } from "@/lib/auth/supabase";

const registerSchema = z
  .object({
    email: z.string().trim().email(),
    password: z.string().min(8, "Password must be at least 8 characters"),
    fullName: z.string().trim().min(1, "Full name is required"),
    phone: z.string().trim().min(1).optional(),
  })
  .strict();

export async function POST(request: Request) {
  try {
    const body = await parseAuthJsonBody(request);
    const input = registerSchema.parse(body);

    const result = await signUpWithPassword(input);
    const profile = result.user ? await ensureUserProfile(result.user) : null;

    return jsonOk(
      {
        user: result.user ?? null,
        profile,
        session: result.session
          ? {
              accessToken: result.session.access_token,
              refreshToken: result.session.refresh_token,
              expiresIn: result.session.expires_in,
              tokenType: result.session.token_type,
            }
          : null,
        requiresEmailConfirmation: !result.session,
      },
      201,
    );
  } catch (error) {
    return jsonError(error);
  }
}
