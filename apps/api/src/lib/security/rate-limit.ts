export interface RateBucket {
  count: number;
  resetAt: number;
}

export interface RateLimitOptions {
  windowMs?: number;
  maxBuckets?: number;
  now?: number;
}

export interface RateLimitResult {
  allowed: boolean;
  retryAfterSec: number;
}

export const DEFAULT_WINDOW_MS = 60_000;
export const DEFAULT_MAX_BUCKETS = 10_000;
export const AUTH_LIMIT_PER_MIN = 120;
export const API_LIMIT_PER_MIN = 600;

/**
 * Removes expired rate-limit buckets and, if still at capacity, evicts the
 * oldest buckets so memory stays bounded without ever disabling rate limiting.
 */
export function pruneRateBuckets(
  buckets: Map<string, RateBucket>,
  now: number,
  maxBuckets: number,
): void {
  for (const [key, bucket] of buckets.entries()) {
    if (bucket.resetAt <= now) {
      buckets.delete(key);
    }
  }

  while (buckets.size >= maxBuckets) {
    const oldestKey = buckets.keys().next().value;
    if (oldestKey === undefined) {
      break;
    }
    buckets.delete(oldestKey);
  }
}

export function checkSlidingWindowRateLimit(
  buckets: Map<string, RateBucket>,
  key: string,
  limit: number,
  options: RateLimitOptions = {},
): RateLimitResult {
  const windowMs = options.windowMs ?? DEFAULT_WINDOW_MS;
  const maxBuckets = options.maxBuckets ?? DEFAULT_MAX_BUCKETS;
  const now = options.now ?? Date.now();

  const existing = buckets.get(key);
  if (existing && existing.resetAt > now) {
    if (existing.count >= limit) {
      return {
        allowed: false,
        retryAfterSec: Math.max(1, Math.ceil((existing.resetAt - now) / 1000)),
      };
    }
    existing.count += 1;
    // Refresh insertion order so active buckets are retained over stale ones.
    buckets.delete(key);
    buckets.set(key, existing);
    return { allowed: true, retryAfterSec: 0 };
  }

  if (existing) {
    buckets.delete(key);
  }

  if (buckets.size >= maxBuckets) {
    pruneRateBuckets(buckets, now, maxBuckets);
  }

  buckets.set(key, { count: 1, resetAt: now + windowMs });
  return { allowed: true, retryAfterSec: 0 };
}

/**
 * Resolves a client identifier for single-instance rate limiting.
 * Arbitrary `X-Forwarded-For` / `X-Real-IP` headers are NOT trusted unless
 * `TRUSTED_PROXY_HEADERS=true` is explicitly configured for a reverse proxy
 * that strips/overwrites client-supplied forwarding headers.
 */
export function resolveClientIdentifier(
  headers: Pick<Headers, "get">,
  options: { trustedProxyHeaders?: boolean; directIp?: string | null } = {},
): string {
  const trustedProxy =
    options.trustedProxyHeaders ??
    process.env.TRUSTED_PROXY_HEADERS === "true";

  if (trustedProxy) {
    const realIp = headers.get("x-real-ip")?.trim();
    if (realIp) {
      return realIp;
    }
    const forwarded = headers.get("x-forwarded-for");
    if (forwarded) {
      // Use the right-most hop appended by the trusted reverse proxy rather
      // than the spoofable left-most client-supplied value.
      const hops = forwarded
        .split(",")
        .map((part) => part.trim())
        .filter(Boolean);
      const lastHop = hops[hops.length - 1];
      if (lastHop) {
        return lastHop;
      }
    }
  }

  return options.directIp?.trim() || "untrusted-proxy-client";
}
