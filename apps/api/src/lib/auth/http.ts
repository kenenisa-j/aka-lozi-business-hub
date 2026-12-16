import { NextResponse } from "next/server";
import {
  InvalidJsonBodyError,
  MAX_JSON_BODY_BYTES,
  PayloadTooLargeError,
  readJsonBodyStreamWithLimit,
} from "@/lib/security/body-limit";
import { ApiError, toErrorResponsePayload } from "./errors";

export { ApiError, toErrorResponsePayload };

export async function parseAuthJsonBody(request: Request): Promise<unknown> {
  try {
    return await readJsonBodyStreamWithLimit(request, MAX_JSON_BODY_BYTES);
  } catch (error) {
    if (error instanceof PayloadTooLargeError) {
      throw new ApiError(413, "PAYLOAD_TOO_LARGE", error.message);
    }
    if (error instanceof InvalidJsonBodyError) {
      throw new ApiError(400, "INVALID_JSON", error.message);
    }
    throw error;
  }
}

export function jsonOk<T>(data: T, status = 200) {
  return NextResponse.json({ ok: true, data }, { status });
}

export function jsonError(error: unknown) {
  const { status, body } = toErrorResponsePayload(error);
  return NextResponse.json(body, { status });
}
