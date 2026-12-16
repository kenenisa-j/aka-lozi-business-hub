import { NextResponse, type NextRequest } from "next/server";
import {
  API_LIMIT_PER_MIN,
  AUTH_LIMIT_PER_MIN,
  checkSlidingWindowRateLimit,
  resolveClientIdentifier,
  type RateBucket,
} from "@/lib/security/rate-limit";

const MAX_BODY_BYTES = 2 * 1024 * 1024; // 2 MiB
const CORS_MAX_AGE_SECONDS = "600";

const globalForRateLimit = globalThis as unknown as {
  __akaLoziRateBuckets?: Map<string, RateBucket>;
};
const buckets =
  globalForRateLimit.__akaLoziRateBuckets ?? new Map<string, RateBucket>();
if (!globalForRateLimit.__akaLoziRateBuckets) {
  globalForRateLimit.__akaLoziRateBuckets = buckets;
}

function getAllowedOrigins(): string[] {
  const raw = process.env.ALLOWED_ORIGINS ?? "";
  return raw
    .split(",")
    .map((o) => o.trim())
    .filter(Boolean);
}

function applySecurityHeaders(response: NextResponse): NextResponse {
  response.headers.set("X-Content-Type-Options", "nosniff");
  response.headers.set("X-Frame-Options", "DENY");
  response.headers.set("Referrer-Policy", "no-referrer");
  response.headers.set("Cache-Control", "no-store");
  response.headers.set("X-DNS-Prefetch-Control", "off");
  return response;
}

export function middleware(request: NextRequest) {
  const pathname = request.nextUrl.pathname;
  const origin = request.headers.get("origin");
  const allowedOrigins = getAllowedOrigins();
  const isAllowedOrigin = Boolean(origin && allowedOrigins.includes(origin));

  if (request.method === "OPTIONS") {
    const preflight = new NextResponse(null, { status: 204 });
    if (isAllowedOrigin && origin) {
      preflight.headers.set("Access-Control-Allow-Origin", origin);
      preflight.headers.set(
        "Access-Control-Allow-Methods",
        "GET, POST, PATCH, DELETE, OPTIONS",
      );
      preflight.headers.set(
        "Access-Control-Allow-Headers",
        "Authorization, Content-Type, Idempotency-Key",
      );
      preflight.headers.set("Access-Control-Max-Age", CORS_MAX_AGE_SECONDS);
      preflight.headers.set("Vary", "Origin");
    }
    return applySecurityHeaders(preflight);
  }

  const contentLengthHeader = request.headers.get("content-length");
  if (contentLengthHeader) {
    const contentLength = Number.parseInt(contentLengthHeader, 10);
    if (Number.isFinite(contentLength) && contentLength > MAX_BODY_BYTES) {
      return applySecurityHeaders(
        NextResponse.json(
          { error: "Request payload exceeds maximum allowed size" },
          { status: 413 },
        ),
      );
    }
  }

  if (pathname !== "/api/health" && pathname !== "/api/health/ready") {
    const isAuthRoute = pathname.startsWith("/api/auth/");
    const limit = isAuthRoute ? AUTH_LIMIT_PER_MIN : API_LIMIT_PER_MIN;
    const clientId = resolveClientIdentifier(request.headers);
    const bucketKey = `${isAuthRoute ? "auth" : "api"}:${clientId}`;
    const rate = checkSlidingWindowRateLimit(buckets, bucketKey, limit);
    if (!rate.allowed) {
      const limited = NextResponse.json(
        { error: "Too many requests; please retry shortly" },
        { status: 429 },
      );
      limited.headers.set("Retry-After", String(rate.retryAfterSec));
      return applySecurityHeaders(limited);
    }
  }

  const response = NextResponse.next();
  if (isAllowedOrigin && origin) {
    response.headers.set("Access-Control-Allow-Origin", origin);
    response.headers.set("Vary", "Origin");
  }
  return applySecurityHeaders(response);
}

export const config = {
  matcher: ["/api/:path*"],
};
