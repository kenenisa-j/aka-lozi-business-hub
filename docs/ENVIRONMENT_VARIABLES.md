# Environment Variables

Never commit `.env` files to Git. Only `.env.example` with safe placeholders belongs in version control.

| Variable | Required | Default | Description |
| --- | --- | --- | --- |
| `DATABASE_URL` | Yes | — | PostgreSQL connection string (Supabase direct or pooler URL). Must never point to local Docker in staging/production. |
| `DATABASE_SSL` | No | `require` | SSL mode for `postgres.js`. `DATABASE_SSL=disable` is **rejected when `NODE_ENV=production`** and is only permitted in local/test environments. |
| `SUPABASE_URL` | Yes | — | Base URL of the Supabase project. When `NODE_ENV=production`, must use `https://` and cannot target `localhost` or loopback addresses (`127.0.0.1`, `::1`, `0.0.0.0`). |
| `SUPABASE_ANON_KEY` | Yes | — | Supabase public anon key used by the server to call `/auth/v1/*`. |
| `AKA_LOZI_FOUNDER_USER_IDS` | Yes (for `/api/v1/onboarding/bootstrap`) | — | Comma-separated list of **exactly three distinct UUIDs** obtained from staging Supabase Auth users, mapped in order to the three configured founders (`Kenenisa Jaleto`, `Abdurahman Kero`, `Abdisa`). Never commit actual founder IDs. |
| `ALLOWED_ORIGINS` | No | `""` | Comma-separated list of allowed browser CORS origins (e.g. `https://app.akalozi.com`). Leave empty if only native mobile clients call the API. |
| `TRUSTED_PROXY_HEADERS` | No | `false` | Set to `true` **only** behind a trusted reverse proxy that strips/overwrites client-supplied `X-Forwarded-For` / `X-Real-IP` headers. |

## Secret Hygiene & Validation Rules
- Do **not** embed `SUPABASE_SERVICE_ROLE_KEY` or `DATABASE_URL` in mobile/client bundles.
- `DATABASE_URL` and `DATABASE_SSL` are validated when the database module loads (`src/db/index.ts`).
- `SUPABASE_URL` and `SUPABASE_ANON_KEY` are validated via `validateSupabaseConfig` (`src/lib/config/env.ts`) on auth calls and by `GET /api/health/ready` (`503` when missing or invalid).
- Never print or return secret values in API responses or logs.

## Test-Only Environment Variables
The variables below are used **only** for local integration tests against the isolated disposable Docker database on port `55432` (never set these against staging/production or commit real credentials):

| Variable | Purpose |
| --- | --- |
| `TEST_API_BASE_URL` | Local API server URL used by integration test runners (e.g. `http://127.0.0.1:3000` or `:3001`). |
| `TEST_DATABASE_URL` | Disposable local PostgreSQL connection string on port `55432` (`aka_lozi_integration`). |
| `AKA_LOZI_INTEGRATION_CONFIRM` | Safety guard (`DISPOSABLE_DOCKER_55432`) required by integration tests before running. |
| `TEST_GOTRUE_PORT` | Local disposable GoTrue auth port (`55433`) for integration tests. |
| `AKA_LOZI_PG_TEST_URL` | Local PostgreSQL test URL used by DB unit/integration helpers against the disposable Docker DB. |
