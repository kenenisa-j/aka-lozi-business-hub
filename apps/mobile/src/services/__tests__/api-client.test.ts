import { ApiClientError, apiRequest, unwrapOkEnvelope } from "@/services/api-client";

/**
 * API client error handling. `fetch` is mocked: no network access, no backend,
 * no database. Response shapes mirror the real backend conventions.
 */

const BASE_URL = "https://api.test.invalid";

function mockFetchResponse(
  status: number,
  body: unknown,
  headers: Record<string, string> = {},
) {
  const text = body === undefined ? "" : typeof body === "string" ? body : JSON.stringify(body);
  const fetchMock = jest.fn().mockResolvedValue({
    ok: status >= 200 && status < 300,
    status,
    headers: new Headers(headers),
    text: () => Promise.resolve(text),
  });
  globalThis.fetch = fetchMock as unknown as typeof fetch;
  return fetchMock;
}

async function captureError(promise: Promise<unknown>): Promise<ApiClientError> {
  try {
    await promise;
  } catch (error) {
    if (error instanceof ApiClientError) return error;
    throw error;
  }
  throw new Error("Expected request to fail");
}

beforeEach(() => {
  process.env.EXPO_PUBLIC_API_BASE_URL = BASE_URL;
  process.env.EXPO_PUBLIC_APP_ENV = "development";
});

describe("apiRequest", () => {
  it("returns the parsed body and sends the bearer token", async () => {
    const fetchMock = mockFetchResponse(200, { ok: true, data: { hello: "world" } });
    const payload = await apiRequest("/api/auth/me", { accessToken: "token-123" });

    expect(unwrapOkEnvelope(payload)).toEqual({ hello: "world" });
    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).toBe(`${BASE_URL}/api/auth/me`);
    expect((init.headers as Record<string, string>).Authorization).toBe(
      "Bearer token-123",
    );
  });

  it("sends extra headers without letting them override auth headers", async () => {
    const fetchMock = mockFetchResponse(201, { approvalRound: {} });
    await apiRequest("/api/v1/x/submit", {
      method: "POST",
      accessToken: "token-123",
      headers: { "Idempotency-Key": "key-1", Authorization: "Bearer forged" },
    });

    const [, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    const headers = init.headers as Record<string, string>;
    expect(headers["Idempotency-Key"]).toBe("key-1");
    expect(headers.Authorization).toBe("Bearer token-123");
  });

  it("parses { ok:false, error:{ code, message, details } } envelopes", async () => {
    mockFetchResponse(400, {
      ok: false,
      error: {
        code: "VALIDATION_ERROR",
        message: "Invalid request payload",
        details: { fieldErrors: { email: ["Invalid email"] } },
      },
    });
    const error = await captureError(apiRequest("/api/auth/login", { method: "POST", body: {} }));
    expect(error.status).toBe(400);
    expect(error.code).toBe("VALIDATION_ERROR");
    expect(error.details).toEqual({ fieldErrors: { email: ["Invalid email"] } });
  });

  it("parses v1 { error: string } responses with a status-derived code", async () => {
    mockFetchResponse(403, { error: 'Forbidden: missing permission "finance.view"' });
    const error = await captureError(apiRequest("/api/v1/businesses/x/founder-balances"));
    expect(error.status).toBe(403);
    expect(error.code).toBe("FORBIDDEN");
    expect(error.message).toContain("finance.view");
  });

  it("reports rate limiting with Retry-After", async () => {
    mockFetchResponse(
      429,
      { error: "Too many requests; please retry shortly" },
      { "Retry-After": "42" },
    );
    const error = await captureError(apiRequest("/api/auth/login", { method: "POST", body: {} }));
    expect(error.code).toBe("RATE_LIMITED");
    expect(error.retryAfterSec).toBe(42);
  });

  it("maps 5xx without a body to SERVER_ERROR", async () => {
    mockFetchResponse(502, undefined);
    const error = await captureError(apiRequest("/api/auth/me"));
    expect(error.code).toBe("SERVER_ERROR");
    expect(error.status).toBe(502);
  });

  it("rejects non-JSON responses", async () => {
    mockFetchResponse(200, "<html>proxy error</html>");
    const error = await captureError(apiRequest("/api/health"));
    expect(error.code).toBe("INVALID_RESPONSE");
  });

  it("classifies network failures as connectivity errors", async () => {
    globalThis.fetch = jest.fn().mockRejectedValue(new TypeError("Network request failed"));
    const error = await captureError(apiRequest("/api/auth/me"));
    expect(error.code).toBe("NETWORK_ERROR");
    expect(error.isConnectivityError).toBe(true);
  });

  it("classifies aborted requests as timeouts", async () => {
    const abort = new Error("Aborted");
    abort.name = "AbortError";
    globalThis.fetch = jest.fn().mockRejectedValue(abort);
    const error = await captureError(apiRequest("/api/auth/me"));
    expect(error.code).toBe("REQUEST_TIMEOUT");
    expect(error.isConnectivityError).toBe(true);
  });

  it("fails fast when the API base URL is not configured", async () => {
    delete process.env.EXPO_PUBLIC_API_BASE_URL;
    const fetchMock = mockFetchResponse(200, {});
    const error = await captureError(apiRequest("/api/auth/me"));
    expect(error.code).toBe("API_NOT_CONFIGURED");
    expect(fetchMock).not.toHaveBeenCalled();
  });
});

describe("unwrapOkEnvelope", () => {
  it("rejects payloads that are not success envelopes", () => {
    expect(() => unwrapOkEnvelope({ data: 1 })).toThrow(ApiClientError);
    expect(() => unwrapOkEnvelope(null)).toThrow(ApiClientError);
  });
});
