import { ZodError } from "zod";
import { ApiError } from "@/lib/auth/supabase-request";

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
    return await request.json();
  } catch {
    throw new ApiError("Request body must be valid JSON", 400);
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
