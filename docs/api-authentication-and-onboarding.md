# AKA LOZI API Authentication and Onboarding

## Authentication provider

`apps/api` exposes authentication endpoints under `/api/auth/register`,
`/api/auth/login`, `/api/auth/refresh`, `/api/auth/logout`, and `/api/auth/me`
that integrate with Supabase Auth (`/auth/v1/*`). Clients authenticate through
these `apps/api` routes (or Supabase Auth directly) using the public anon key
configured on the server (`SUPABASE_ANON_KEY`) and bearer access tokens; never
put a service-role key in a client.

For endpoint request/response shapes and onboarding/business routes, see
`docs/api-auth-and-business.md`.

| Method and URL | Request | Response | Authentication and errors |
|---|---|---|---|
| `POST {SUPABASE_URL}/auth/v1/signup` | JSON `{ "email": "...", "password": "...", "data": { "full_name": "..." } }`; `apikey: {SUPABASE_ANON_KEY}` | Supabase Auth user and, when email confirmation is disabled, a session containing access and refresh tokens. With confirmation enabled, the session may be null until confirmation. | Direct Supabase Auth registration endpoint. Supabase returns validation and duplicate-account errors; clients using the backend API call `POST /api/auth/register`, which integrates with this endpoint and syncs the user profile. |
| `POST {SUPABASE_URL}/auth/v1/token?grant_type=password` | JSON `{ "email": "...", "password": "..." }`; `apikey: {SUPABASE_ANON_KEY}` | Supabase Auth session and user on success. | Public login. Invalid credentials or an unconfirmed account are rejected by Supabase. |
| `POST {SUPABASE_URL}/auth/v1/token?grant_type=refresh_token` | JSON `{ "refresh_token": "..." }`; `apikey: {SUPABASE_ANON_KEY}` | A refreshed Supabase Auth session and user on success. | Requires a valid refresh token; invalid or expired refresh tokens are rejected by Supabase. |
| `POST {SUPABASE_URL}/auth/v1/logout` | No body; `apikey` and `Authorization: Bearer <access-token>` | Supabase Auth success response (normally `204 No Content`). | Requires a valid access token; invalid or expired sessions are rejected by Supabase. |

For every protected `apps/api` route, send
`Authorization: Bearer <access-token>`. The API calls
`{SUPABASE_URL}/auth/v1/user` for each request and derives the actor UUID only
from the verified response. Missing, invalid, and expired tokens return `401`;
an Auth-provider outage fails closed with `503`.

All versioned business endpoints also require an active membership in the
business identified by the URL. Their service layer checks the specific
server-side role or permission before reading or changing business data.
Unauthenticated users receive `401`; non-members or callers lacking permission
receive `403`. The API database connection may bypass PostgreSQL RLS, so these
backend checks are mandatory.

## One-time business onboarding

Before calling the API onboarding route, all three founders must register with
Supabase Auth. Configure the server-only variable
`AKA_LOZI_FOUNDER_USER_IDS` with exactly three comma-separated Auth UUIDs in
founder order: Kenenisa Jaleto, Abdurahman Kero, Abdisa. Do not send these IDs
in an API request. If the variable is missing or invalid, onboarding returns
`503` without creating data.

| Method and URL | Request | Response | Authentication and errors |
|---|---|---|---|
| `POST /api/v1/onboarding/bootstrap` | No body. Client-supplied IDs, roles, and memberships are not used. | `201` with `{ "businessId", "slug", "founderCount": 3, "sharesPerFounder": 1, "totalShares": 3 }`. | Requires a valid Supabase access token, and the verified actor must match one configured founder. Returns `401` for missing/invalid token, `403` for a non-founder, `409` if the founders are not yet registered or the workspace already exists, and `503` if server configuration is unavailable. |

The route creates the workspace, profiles, settings, chart of accounts, and
three active partner memberships in one database transaction. Profiles are
created if missing and synchronized to the configured founder names. All
founders receive the same `partner` role and one share each. The database
ownership invariant remains the final enforcement layer; a failed transaction
does not leave a partial business. The authenticated initiating founder is
recorded as the creator and audit actor. A repeated bootstrap is rejected.

Onboarding intentionally does not use a Supabase service-role key and does not
invite users. Founders use the normal Supabase Auth registration flow above,
then one configured founder initiates the one-time bootstrap.
