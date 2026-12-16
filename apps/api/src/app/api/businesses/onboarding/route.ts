import {
  bootstrapAkaLoziWorkspace,
  bootstrapFoundersSchema,
} from "@/db/bootstrap";
import { ApiError, jsonError, jsonOk, parseAuthJsonBody } from "@/lib/auth/http";
import { authenticateRequest } from "@/lib/auth/session";

export async function POST(request: Request) {
  try {
    const { actor } = await authenticateRequest(request);

    const body = await parseAuthJsonBody(request);

    const parsed = bootstrapFoundersSchema.parse(body);

    const callerIsFounder = parsed.founders.some(
      (founder) => founder.userId === actor.userId,
    );
    if (!callerIsFounder) {
      throw new ApiError(
        403,
        "FORBIDDEN",
        "Authenticated user must be one of the three founders being onboarded",
      );
    }

    try {
      const result = await bootstrapAkaLoziWorkspace(parsed, actor);
      return jsonOk(result, 201);
    } catch (err) {
      if (err instanceof Error) {
        if (err.message.includes("already been bootstrapped")) {
          throw new ApiError(409, "ALREADY_BOOTSTRAPPED", err.message);
        }
        if (err.message.includes("Supabase Auth user(s) not found")) {
          throw new ApiError(400, "FOUNDER_AUTH_USER_NOT_FOUND", err.message);
        }
      }
      throw err;
    }
  } catch (error) {
    return jsonError(error);
  }
}
