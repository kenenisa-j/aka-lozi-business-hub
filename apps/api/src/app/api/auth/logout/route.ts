import { jsonError, jsonOk } from "@/lib/auth/http";
import { authenticateRequest } from "@/lib/auth/session";
import { signOutSession } from "@/lib/auth/supabase";

export async function POST(request: Request) {
  try {
    const { accessToken } = await authenticateRequest(request);
    await signOutSession(accessToken);
    return jsonOk({ signedOut: true });
  } catch (error) {
    return jsonError(error);
  }
}
