export interface ApiSuccessEnvelope<T> {
  ok: true;
  data: T;
}

export interface ApiErrorDetail {
  code: string;
  message: string;
}

export interface ApiErrorEnvelope {
  ok: false;
  error: ApiErrorDetail;
}

export type ApiEnvelope<T> = ApiSuccessEnvelope<T> | ApiErrorEnvelope;

export interface HealthResponse {
  status: string;
  service: string;
}

// ---- Auth contract (apps/api/src/app/api/auth/*) ----

export type MemberRole = "partner" | "manager" | "accountant" | "staff" | "sales_operator";

export interface AuthUserSummary {
  id: string;
  email: string | null;
}

/** Row of the `profiles` table returned by /api/auth/login and /api/auth/me. */
export interface UserProfile {
  id: string;
  fullName: string;
  phone: string | null;
  avatarUrl: string | null;
}

/**
 * Active membership. `/me` includes businessStatus and joinedAt; `/login` does not,
 * so the app always loads the account through `/me`.
 */
export interface BusinessMembershipSummary {
  businessId: string;
  businessName: string;
  businessSlug: string;
  businessStatus: "active" | "archived" | null;
  role: MemberRole;
  ownershipShares: number;
  ownershipPercentage: number;
  joinedAt: string | null;
}

/** Tokens returned by /login, /register (when no email confirmation) and /refresh. */
export interface SessionTokensPayload {
  accessToken: string;
  refreshToken: string;
  expiresIn: number;
  tokenType: string;
}

export interface AccountSnapshot {
  user: AuthUserSummary;
  profile: UserProfile | null;
  memberships: BusinessMembershipSummary[];
}

export interface RegisterResult {
  session: SessionTokensPayload | null;
  requiresEmailConfirmation: boolean;
}
