export const MAX_JSON_BODY_BYTES = 2 * 1024 * 1024; // 2 MiB

export class PayloadTooLargeError extends Error {
  readonly status = 413;
  constructor(message = "Request payload exceeds maximum allowed size") {
    super(message);
    this.name = "PayloadTooLargeError";
  }
}

export class InvalidJsonBodyError extends Error {
  readonly status = 400;
  constructor(message = "Request body must be valid JSON") {
    super(message);
    this.name = "InvalidJsonBodyError";
  }
}

/**
 * Reads a request body stream up to `maxBytes`, cancelling and rejecting with
 * `PayloadTooLargeError` (413) as soon as the limit is exceeded.
 */
export async function readJsonBodyStreamWithLimit(
  request: Request,
  maxBytes = MAX_JSON_BODY_BYTES,
): Promise<unknown> {
  const contentLengthHeader = request.headers.get("content-length")?.trim();
  if (contentLengthHeader !== undefined && contentLengthHeader !== "") {
    if (!/^\d+$/.test(contentLengthHeader)) {
      throw new InvalidJsonBodyError("Invalid Content-Length header");
    }
    const declaredLength = Number.parseInt(contentLengthHeader, 10);
    if (!Number.isSafeInteger(declaredLength) || declaredLength > maxBytes) {
      throw new PayloadTooLargeError();
    }
  }

  if (!request.body) {
    throw new InvalidJsonBodyError();
  }

  const reader = request.body.getReader();
  const chunks: Uint8Array[] = [];
  let totalBytes = 0;

  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) {
        break;
      }
      if (value) {
        totalBytes += value.byteLength;
        if (totalBytes > maxBytes) {
          await reader.cancel().catch(() => {});
          throw new PayloadTooLargeError();
        }
        chunks.push(value);
      }
    }
  } finally {
    reader.releaseLock();
  }

  const buffer = new Uint8Array(totalBytes);
  let offset = 0;
  for (const chunk of chunks) {
    buffer.set(chunk, offset);
    offset += chunk.byteLength;
  }

  const text = new TextDecoder().decode(buffer);
  try {
    return JSON.parse(text);
  } catch {
    throw new InvalidJsonBodyError();
  }
}
