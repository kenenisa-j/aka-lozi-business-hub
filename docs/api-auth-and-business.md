# AKA LOZI — Authentication & Business Access API

All endpoints return `{ "ok": true, "data": ... }` on success or `{ "ok": false, "error": { "code": "...", "message": "..." } }` on failure.

---

## 1. Health Check
- **Method & URL:** `GET /api/health`
- **Auth:** None
- **Response (`200`):** `{ "status": "ok", "service": "@aka-lozi/api" }`

---

## 2. Register
- **Method & URL:** `POST /api/auth/register`
- **Auth:** None
- **Request Body:**
  ```json
  {
    "email": "founder@example.com",
    "password": "string (min 8 chars)",
    "fullName": "Kenenisa Jaleto",
    "phone": "+251900000000"
  }
  ```
- **Response (`201`):**
  ```json
  {
    "ok": true,
    "data": {
      "user": { "id": "uuid", "email": "..." },
      "profile": { "id": "uuid", "fullName": "...", "phone": null },
      "session": { "accessToken": "...", "refreshToken": "...", "expiresIn": 3600, "tokenType": "bearer" },
      "requiresEmailConfirmation": false
    }
  }
  ```
- **Errors:** `400 VALIDATION_ERROR` | `409 USER_ALREADY_EXISTS` | `502 AUTH_PROVIDER_ERROR`

---

## 3. Login
- **Method & URL:** `POST /api/auth/login`
- **Auth:** None
- **Request Body:**
  ```json
  { "email": "founder@example.com", "password": "string" }
  ```
- **Response (`200`):** Returns `user`, synced `profile`, active `memberships` (with calculated `ownershipPercentage`), and `session` tokens.
- **Errors:** `400 VALIDATION_ERROR` | `401 INVALID_OR_EXPIRED_TOKEN` | `502 AUTH_PROVIDER_ERROR`

---

## 4. Refresh Session
- **Method & URL:** `POST /api/auth/refresh`
- **Auth:** None (uses `refreshToken` in body)
- **Request Body:** `{ "refreshToken": "..." }`
- **Response (`200`):** `{ "ok": true, "data": { "session": { "accessToken": "...", "refreshToken": "...", "expiresIn": 3600, "tokenType": "bearer" } } }`
- **Errors:** `400 VALIDATION_ERROR` | `401 INVALID_OR_EXPIRED_TOKEN`

---

## 5. Logout
- **Method & URL:** `POST /api/auth/logout`
- **Auth:** `Authorization: Bearer <accessToken>`
- **Response (`200`):** `{ "ok": true, "data": { "signedOut": true } }`
- **Errors:** `401 MISSING_AUTH_HEADER` | `401 INVALID_AUTH_HEADER` | `401 INVALID_OR_EXPIRED_TOKEN`

---

## 6. Current User & Memberships
- **Method & URL:** `GET /api/auth/me`
- **Auth:** `Authorization: Bearer <accessToken>`
- **Authorization:** Verified Supabase Auth user; auto-syncs `profiles` row if missing; returns only `active` memberships.
- **Response (`200`):** `{ "ok": true, "data": { "user": { "id": "...", "email": "..." }, "profile": { ... }, "memberships": [...] } }`
- **Errors:** `401 MISSING_AUTH_HEADER` | `401 INVALID_OR_EXPIRED_TOKEN`

---

## 7. Business Onboarding (One-Time Three-Founder Bootstrap)
- **Method & URL:** `POST /api/businesses/onboarding`
- **Auth:** `Authorization: Bearer <accessToken>`
- **Authorization:** Authenticated user (`actor.userId`) must be one of the 3 founders in `founders`; all 3 UUIDs must be distinct and exist in `auth.users`.
- **Request Body (strict, extra fields rejected):**
  ```json
  {
    "founders": [
      { "userId": "uuid-1", "fullName": "Kenenisa Jaleto" },
      { "userId": "uuid-2", "fullName": "Abdurahman Kero" },
      { "userId": "uuid-3", "fullName": "Abdisa" }
    ]
  }
  ```
- **Response (`201`):**
  ```json
  {
    "ok": true,
    "data": {
      "businessId": "uuid",
      "slug": "aka-lozi",
      "founderCount": 3,
      "sharesPerFounder": 1,
      "totalShares": 3
    }
  }
  ```
- **Errors:** `400 VALIDATION_ERROR` | `400 FOUNDER_AUTH_USER_NOT_FOUND` | `401` | `403 FORBIDDEN` | `409 ALREADY_BOOTSTRAPPED`

---

## 8. Get Business Workspace & Members
- **Method & URL:** `GET /api/businesses/{businessId}`
- **Auth:** `Authorization: Bearer <accessToken>`
- **Authorization:** `requireActiveMember(actor, businessId)` — rejects non-members, inactive/removed members, and cross-business access (`403`).
- **Response (`200`):** Returns `business`, `settings`, `currentMembership`, and active `members` with `ownershipShares` and calculated `ownershipPercentage`.
- **Errors:** `400 VALIDATION_ERROR` | `401` | `403 FORBIDDEN` | `404 BUSINESS_NOT_FOUND`

---

## 9. Update Business Settings
- **Method & URL:** `PATCH /api/businesses/{businessId}/settings`
- **Auth:** `Authorization: Bearer <accessToken>`
- **Authorization:** `requireBusinessPermission(actor, businessId, "business.manage")` (partners only).
- **Request Body (strict):**
  ```json
  { "name": "AKA LOZI", "country": "Ethiopia", "timezone": "Africa/Addis_Ababa" }
  ```
- **Response (`200`):** Returns updated `{ "business": ..., "settings": ... }` and writes a transactional `business.settings_updated` record in `audit_logs`.
- **Errors:** `400 VALIDATION_ERROR` | `401` | `403 FORBIDDEN` | `404 BUSINESS_NOT_FOUND`
