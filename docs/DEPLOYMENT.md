# Deployment Procedure

## 1. Pre-Deployment Checklist
1. Confirm integration phases (A–J) pass against the disposable Docker DB and review any known Node ESM unit-test runner limitations documented in `docs/PRODUCTION_READINESS.md`.
2. Confirm `npm.cmd run build` and `npm.cmd run lint` succeed with zero errors in `apps/api`.
3. Verify target environment variables: `DATABASE_URL`, `DATABASE_SSL=require`, `SUPABASE_URL` (`https://`), `SUPABASE_ANON_KEY`, `AKA_LOZI_FOUNDER_USER_IDS` (three distinct mapped founder UUIDs), `ALLOWED_ORIGINS`, and `TRUSTED_PROXY_HEADERS=false` until proxy-header behavior on the target platform is verified.
4. Review pending Drizzle migrations in `apps/api/drizzle/` against `drizzle.__drizzle_migrations` in the target environment.
5. Hosting note: **Railway** is a recommended Node.js hosting target for staging/production, not a currently provisioned or verified deployment.

## 2. Build & Start (`apps/api`)
```bash
cd apps/api
npm ci
npm run build
npm run start
```

## 3. Post-Deployment Verification
1. `GET /api/health` returns `200` (`status: "ok"`).
2. `GET /api/health/ready` returns `200` (`status: "ready"`, `database: "ok"`, `authConfig: "ok"`).
3. `GET /api/v1/businesses/<uuid>/expenses` without `Authorization` returns `401`.
4. Authenticated smoke test (`POST /api/auth/login` -> `GET /api/auth/me`) succeeds.

## 4. Rollback Considerations
- Application code rollback: redeploy the previous container/release artifact.
- Database migrations are additive and non-destructive; do **not** drop tables or rewrite applied migrations during an app rollback.
