import { ApiClientError } from "@/services/api-client";
import type {
  AccountSnapshot,
  BusinessMembershipSummary,
  MemberRole,
  RegisterResult,
  SessionTokensPayload,
  UserProfile,
} from "@/types/api";

/**
 * Runtime parsers for the backend auth contract. Responses are validated rather
 * than trusted so a malformed payload can never be persisted as a session.
 */

const ROLES: readonly MemberRole[] = ["partner", "manager", "accountant", "staff"];

function invalid(what: string): never {
  throw new ApiClientError(
    `Unexpected ${what} format from server.`,
    "INVALID_RESPONSE",
    null,
  );
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function optionalString(value: unknown): string | null {
  return typeof value === "string" ? value : null;
}

export function parseSessionTokens(value: unknown): SessionTokensPayload {
  if (
    !isRecord(value) ||
    typeof value.accessToken !== "string" ||
    value.accessToken.length === 0 ||
    typeof value.refreshToken !== "string" ||
    value.refreshToken.length === 0 ||
    typeof value.expiresIn !== "number" ||
    !Number.isFinite(value.expiresIn) ||
    value.expiresIn <= 0
  ) {
    invalid("session");
  }
  return {
    accessToken: value.accessToken,
    refreshToken: value.refreshToken,
    expiresIn: value.expiresIn,
    tokenType: typeof value.tokenType === "string" ? value.tokenType : "bearer",
  };
}

function parseProfile(value: unknown): UserProfile | null {
  if (!isRecord(value) || typeof value.id !== "string") {
    return null;
  }
  return {
    id: value.id,
    fullName: typeof value.fullName === "string" ? value.fullName : "",
    phone: optionalString(value.phone),
    avatarUrl: optionalString(value.avatarUrl),
  };
}

function parseMembership(value: unknown): BusinessMembershipSummary | null {
  if (
    !isRecord(value) ||
    typeof value.businessId !== "string" ||
    typeof value.businessName !== "string" ||
    typeof value.role !== "string" ||
    !ROLES.includes(value.role as MemberRole)
  ) {
    return null;
  }
  const status = value.businessStatus;
  return {
    businessId: value.businessId,
    businessName: value.businessName,
    businessSlug: typeof value.businessSlug === "string" ? value.businessSlug : "",
    businessStatus: status === "active" || status === "archived" ? status : null,
    role: value.role as MemberRole,
    ownershipShares:
      typeof value.ownershipShares === "number" ? value.ownershipShares : 0,
    ownershipPercentage:
      typeof value.ownershipPercentage === "number"
        ? value.ownershipPercentage
        : 0,
    joinedAt: optionalString(value.joinedAt),
  };
}

/** Parses the `data` of GET /api/auth/me. */
export function parseAccountSnapshot(value: unknown): AccountSnapshot {
  if (!isRecord(value) || !isRecord(value.user) || typeof value.user.id !== "string") {
    invalid("account");
  }
  const memberships = Array.isArray(value.memberships)
    ? value.memberships
        .map(parseMembership)
        .filter((m): m is BusinessMembershipSummary => m !== null)
    : [];
  return {
    user: { id: value.user.id, email: optionalString(value.user.email) },
    profile: parseProfile(value.profile),
    memberships,
  };
}

/** Parses the `data` of POST /api/auth/login (only the session is used). */
export function parseLoginSession(value: unknown): SessionTokensPayload {
  if (!isRecord(value)) {
    invalid("login");
  }
  return parseSessionTokens(value.session);
}

/** Parses the `data` of POST /api/auth/register. */
export function parseRegisterResult(value: unknown): RegisterResult {
  if (!isRecord(value)) {
    invalid("registration");
  }
  const session =
    value.session === null || value.session === undefined
      ? null
      : parseSessionTokens(value.session);
  return {
    session,
    requiresEmailConfirmation:
      value.requiresEmailConfirmation === true || session === null,
  };
}

/** Parses the `data` of POST /api/auth/refresh. */
export function parseRefreshSession(value: unknown): SessionTokensPayload {
  if (!isRecord(value)) {
    invalid("refresh");
  }
  return parseSessionTokens(value.session);
}
