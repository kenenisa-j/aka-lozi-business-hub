import { getApiConfig } from "@/lib/env";
import { connectivity } from "@/offline/connectivity";

/**
 * The backend uses two response conventions (verified against apps/api):
 *
 * - `/api/auth/*`, `/api/businesses/*`:
 *     success `{ ok: true, data }`, failure `{ ok: false, error: { code, message, details? } }`
 * - `/api/v1/*` and middleware rejections (429 rate limit, 413 body size):
 *     success = raw JSON, failure `{ error: "<message>", details? }`
 *
 * `apiRequest` returns the parsed JSON body as-is; use `unwrapOkEnvelope` for the
 * first convention. Errors from both conventions become `ApiClientError`.
 *
 * Security: this module never logs URLs, headers, bodies, or tokens.
 */

export class ApiClientError extends Error {
  readonly code: string;
  readonly status: number | null;
  readonly details: unknown;
  readonly retryAfterSec: number | null;

  constructor(
    message: string,
    code: string,
    status: number | null = null,
    extras: { details?: unknown; retryAfterSec?: number | null } = {},
  ) {
    super(message);
    this.name = "ApiClientError";
    this.code = code;
    this.status = status;
    this.details = extras.details;
    this.retryAfterSec = extras.retryAfterSec ?? null;
  }

  /** True when the request never got a usable HTTP response. */
  get isConnectivityError(): boolean {
    return this.code === "NETWORK_ERROR" || this.code === "REQUEST_TIMEOUT";
  }
}

export interface RequestOptions {
  method?: "GET" | "POST" | "PATCH" | "PUT" | "DELETE";
  body?: unknown;
  accessToken?: string;
  timeoutMs?: number;
  /**
   * Extra request headers (e.g. `Idempotency-Key`). They cannot override
   * Accept, Content-Type or Authorization, which this client controls.
   */
  headers?: Record<string, string>;
}

const DEFAULT_TIMEOUT_MS = 15_000;
const RESERVED_HEADERS = /^(accept|content-type|authorization)$/i;

const STATUS_CODE_FALLBACK: Record<number, string> = {
  400: "BAD_REQUEST",
  401: "UNAUTHORIZED",
  403: "FORBIDDEN",
  404: "NOT_FOUND",
  409: "CONFLICT",
  413: "PAYLOAD_TOO_LARGE",
  429: "RATE_LIMITED",
};

export async function apiRequest<T = unknown>(
  path: string,
  options: RequestOptions = {},
): Promise<T> {
  const config = getApiConfig();
  if (!config.isConfigured || !config.baseUrl) {
    throw new ApiClientError(
      config.configError ?? "API base URL is not configured.",
      "API_NOT_CONFIGURED",
      null,
    );
  }

  const controller = new AbortController();
  const timeout = setTimeout(
    () => controller.abort(),
    options.timeoutMs ?? DEFAULT_TIMEOUT_MS,
  );

  const normalizedPath = path.startsWith("/") ? path : `/${path}`;
  const url = `${config.baseUrl}${normalizedPath}`;

  const headers: Record<string, string> = {};
  for (const [name, value] of Object.entries(options.headers ?? {})) {
    if (!RESERVED_HEADERS.test(name)) headers[name] = value;
  }
  headers.Accept = "application/json";
  if (options.body !== undefined) {
    headers["Content-Type"] = "application/json";
  }
  if (options.accessToken) {
    headers.Authorization = `Bearer ${options.accessToken}`;
  }

  try {
    const response = await fetch(url, {
      method: options.method ?? "GET",
      headers,
      body:
        options.body !== undefined ? JSON.stringify(options.body) : undefined,
      signal: controller.signal,
    });

    connectivity.reportReachable();
    const text = await response.text();
    let payload: unknown = null;

    if (text.length > 0) {
      try {
        payload = JSON.parse(text) as unknown;
      } catch {
        throw new ApiClientError(
          "Unexpected non-JSON response from server.",
          "INVALID_RESPONSE",
          response.status,
        );
      }
    }

    if (!response.ok) {
      throw toHttpError(response.status, payload, response.headers);
    }

    return payload as T;
  } catch (error) {
    if (error instanceof ApiClientError) {
      throw error;
    }
    connectivity.reportUnreachable();
    if (error instanceof Error && error.name === "AbortError") {
      throw new ApiClientError(
        "Request timed out. Check your connection and try again.",
        "REQUEST_TIMEOUT",
        null,
      );
    }
    throw new ApiClientError(
      "You're offline or AKA LOZI can't be reached. Check your connection.",
      "NETWORK_ERROR",
      null,
    );
  } finally {
    clearTimeout(timeout);
  }
}

/** Unwraps `{ ok: true, data }`; throws INVALID_RESPONSE for anything else. */
export function unwrapOkEnvelope<T>(payload: unknown): T {
  if (
    isRecord(payload) &&
    payload.ok === true &&
    Object.prototype.hasOwnProperty.call(payload, "data")
  ) {
    return payload.data as T;
  }
  throw new ApiClientError(
    "Unexpected response format from server.",
    "INVALID_RESPONSE",
    null,
  );
}

function toHttpError(
  status: number,
  payload: unknown,
  headers: Headers,
): ApiClientError {
  const fallbackCode =
    STATUS_CODE_FALLBACK[status] ?? (status >= 500 ? "SERVER_ERROR" : "HTTP_ERROR");
  let code = fallbackCode;
  let message: string | undefined;
  let details: unknown;

  if (isRecord(payload)) {
    const err = payload.error;
    if (isRecord(err)) {
      // { ok: false, error: { code, message, details } }
      if (typeof err.code === "string") code = err.code;
      if (typeof err.message === "string") message = err.message;
      details = err.details;
    } else if (typeof err === "string") {
      // { error: "message", details? }
      message = err;
      details = payload.details;
    }
  }

  let retryAfterSec: number | null = null;
  if (status === 429) {
    const raw = Number.parseInt(headers.get("retry-after") ?? "", 10);
    retryAfterSec = Number.isFinite(raw) && raw > 0 ? raw : null;
  }

  return new ApiClientError(
    message ?? defaultMessageForStatus(status, retryAfterSec),
    code,
    status,
    { details, retryAfterSec },
  );
}

function defaultMessageForStatus(
  status: number,
  retryAfterSec: number | null,
): string {
  if (status === 429) {
    return retryAfterSec
      ? `Too many requests. Please wait ${retryAfterSec}s and try again.`
      : "Too many requests. Please wait a moment and try again.";
  }
  if (status >= 500) {
    return "The server encountered a problem. Please try again shortly.";
  }
  return `Request failed with status ${status}.`;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
