import { ZodError } from "zod";
import { ApiError } from "@/lib/auth/supabase-request";
import {
  InvalidJsonBodyError,
  MAX_JSON_BODY_BYTES,
  PayloadTooLargeError,
  readJsonBodyStreamWithLimit,
} from "@/lib/security/body-limit";

export { MAX_JSON_BODY_BYTES };

export function errorResponse(error: unknown) {
  if (error instanceof ApiError) {
    return Response.json({ error: error.message }, { status: error.status });
  }

  if (error instanceof ZodError) {
    return Response.json(
      { error: "Request validation failed", details: error.flatten() },
      { status: 400 },
    );
  }

  if (error instanceof Error && error.message.startsWith("Forbidden:")) {
    return Response.json({ error: error.message }, { status: 403 });
  }

  if (error instanceof Error && error.message.startsWith("Not found:")) {
    return Response.json({ error: error.message }, { status: 404 });
  }

  if (error instanceof Error && error.message.startsWith("Conflict:")) {
    return Response.json({ error: error.message }, { status: 409 });
  }

  console.error("Unhandled API route error", error);
  return Response.json({ error: "Internal server error" }, { status: 500 });
}

export async function parseJsonBody(request: Request): Promise<unknown> {
  try {
    return await readJsonBodyStreamWithLimit(request, MAX_JSON_BODY_BYTES);
  } catch (error) {
    if (error instanceof PayloadTooLargeError) {
      throw new ApiError(error.message, 413);
    }
    if (error instanceof InvalidJsonBodyError) {
      throw new ApiError(error.message, 400);
    }
    throw error;
  }
}

export async function safely(
  handler: () => Promise<Response>,
): Promise<Response> {
  try {
    return await handler();
  } catch (error) {
    return errorResponse(error);
  }
}
