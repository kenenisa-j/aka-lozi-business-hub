# AKA LOZI Business Hub — Production Readiness

## 1. Architecture Summary
- **Runtime:** Next.js 15 App Router API (`apps/api`, `@aka-lozi/api`) on Node.js 22+.
- **Database:** PostgreSQL (Supabase) accessed via `postgres.js` + Drizzle ORM (`apps/api/src/db`).
- **Authentication:** Server-side Bearer token verification against Supabase Auth (`/auth/v1/user`), deriving `actor.userId` exclusively from verified auth responses (`src/lib/auth/supabase-request.ts`).
- **Authorization:** Server-side membership, role, and permission checks (`src/lib/auth/authorization.ts`), plus PostgreSQL RLS policies and append-only triggers.

## 2. Required Infrastructure
- Managed PostgreSQL 16+ (Supabase) with automated daily backups and point-in-time recovery (PITR).
- Supabase Auth project with email/password enabled and refresh-token rotation enabled.
- Node.js 22+ container/runtime behind a **trusted TLS-terminating reverse proxy** that strips/overwrites client-supplied `X-Forwarded-For` / `X-Real-IP` headers before forwarding to the API.
- **Distributed Rate Limiting (Future Infrastructure Requirement):** The built-in `src/middleware.ts` rate limiter uses a bounded in-memory `Map` (`10,000` buckets max, pruning expired and oldest entries) and is **single-instance only**. Multi-instance/autoscaling production deployments require an external Redis-backed or edge WAF rate limiter.

## 3. Health Checks
- **Liveness:** `GET /api/health` -> `200 { "status": "ok", "service": "@aka-lozi/api" }`.
- **Readiness:** `GET /api/health/ready` -> executes `SELECT 1` and validates `SUPABASE_URL` format + `SUPABASE_ANON_KEY` presence (`200` when ready, `503` when DB or auth config is missing/invalid). Neither endpoint exposes credentials, URLs, or raw SQL errors.

## 4. Security & Logging Controls
- Security headers applied on `/api/*` via `src/middleware.ts` (`X-Content-Type-Options: nosniff`, `X-Frame-Options: DENY`, `Referrer-Policy: no-referrer`, `Cache-Control: no-store`, `X-DNS-Prefetch-Control: off`).
- Strict `ALLOWED_ORIGINS` CORS allowlist with `Access-Control-Max-Age: 600` on valid `OPTIONS` preflights.
- **2 MiB request body-size cap (`413`):** Enforced both at `middleware.ts` (`Content-Length`) and while streaming the request body in `readJsonBodyWithLimit` (`src/lib/api/route-utils.ts`), so chunked requests without `Content-Length` cannot exceed 2 MiB.
- Per-instance sliding-window rate limits (`120/min` auth, `600/min` API) in `src/middleware.ts`. Client-supplied `X-Forwarded-For` / `X-Real-IP` headers are ignored unless `TRUSTED_PROXY_HEADERS=true` is explicitly set (keep `false` until proxy behavior is verified).
- **Founder configuration:** `AKA_LOZI_FOUNDER_USER_IDS` must specify exactly three distinct mapped founder UUIDs for `/api/v1/onboarding/bootstrap`.
- Production TLS enforcement (`NODE_ENV=production`): `DATABASE_SSL=disable` and non-HTTPS or localhost/loopback `SUPABASE_URL` values are rejected.
- Structured stdout logging should be collected by the hosting platform; never log `Authorization`, `apikey`, tokens, or `DATABASE_URL`.

## 5. Storage Assumptions
- Private Supabase Storage buckets and signed-URL upload workflows are **not implemented** yet in `apps/api`; attachment metadata/paths are validated as strings where present.

## 6. Known Limitations & Current Readiness Status
- **Status: Not yet production-ready.** No staging environment is currently provisioned or verified.
- **Known unit-test runner issue:** Under `node --experimental-strip-types --test`, two existing unit tests (`src/lib/auth/__tests__/supabase-request.test.mjs` and `src/lib/onboarding/__tests__/founder-config.test.mjs`) fail with `ERR_MODULE_NOT_FOUND` for `next/server` under Node's native ESM loader.
- Multi-instance production deployments still require external/distributed rate limiting.
