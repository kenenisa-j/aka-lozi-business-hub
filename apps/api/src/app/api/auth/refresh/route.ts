import { z } from "zod";
import { jsonError, jsonOk, parseAuthJsonBody } from "@/lib/auth/http";
import { refreshAuthSession } from "@/lib/auth/supabase";

const refreshSchema = z
  .object({
    refreshToken: z.string().min(1, "Refresh token is required"),
  })
  .strict();

export async function POST(request: Request) {
  try {
    const body = await parseAuthJsonBody(request);
    const { refreshToken } = refreshSchema.parse(body);

    const session = await refreshAuthSession(refreshToken);

    return jsonOk({
      session: {
        accessToken: session.access_token,
        refreshToken: session.refresh_token,
        expiresIn: session.expires_in,
        tokenType: session.token_type,
      },
    });
  } catch (error) {
    return jsonError(error);
  }
}
