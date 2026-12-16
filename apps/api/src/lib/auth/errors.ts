import { ZodError } from "zod";

export class ApiError extends Error {
  readonly status: number;
  readonly code: string;

  constructor(status: number, code: string, message: string) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

export interface ErrorResponsePayload {
  status: number;
  body: {
    ok: false;
    error: {
      code: string;
      message: string;
      details?: unknown;
    };
  };
}

export function toErrorResponsePayload(error: unknown): ErrorResponsePayload {
  if (error instanceof ApiError) {
    return {
      status: error.status,
      body: { ok: false, error: { code: error.code, message: error.message } },
    };
  }

  if (error instanceof ZodError) {
    return {
      status: 400,
      body: {
        ok: false,
        error: {
          code: "VALIDATION_ERROR",
          message: "Invalid request payload",
          details: error.flatten(),
        },
      },
    };
  }

  if (error instanceof Error && error.message.startsWith("Forbidden:")) {
    return {
      status: 403,
      body: {
        ok: false,
        error: { code: "FORBIDDEN", message: error.message },
      },
    };
  }

  return {
    status: 500,
    body: {
      ok: false,
      error: { code: "INTERNAL_ERROR", message: "An unexpected error occurred" },
    },
  };
}
