import { ApiClientError } from "@/services/api-client";
import {
  parseAccountSnapshot,
  parseLoginSession,
  parseRefreshSession,
  parseRegisterResult,
} from "@/features/auth/contracts";
import {
  describeAuthError,
  hasErrors,
  serverFieldErrors,
  validateLoginForm,
  validateRegisterForm,
} from "@/features/auth/validation";

const tokens = {
  accessToken: "access",
  refreshToken: "refresh",
  expiresIn: 3600,
  tokenType: "bearer",
};

describe("auth contract parsers", () => {
  it("parses the /login session", () => {
    expect(parseLoginSession({ user: {}, memberships: [], session: tokens })).toEqual(tokens);
  });

  it("rejects sessions with missing or empty tokens", () => {
    expect(() => parseLoginSession({ session: { ...tokens, accessToken: "" } })).toThrow(
      ApiClientError,
    );
    expect(() => parseRefreshSession({ session: { ...tokens, expiresIn: 0 } })).toThrow(
      ApiClientError,
    );
    expect(() => parseRefreshSession({})).toThrow(ApiClientError);
  });

  it("parses registration with and without an issued session", () => {
    expect(parseRegisterResult({ session: tokens, requiresEmailConfirmation: false })).toEqual({
      session: tokens,
      requiresEmailConfirmation: false,
    });
    expect(
      parseRegisterResult({ user: { id: "u1" }, session: null, requiresEmailConfirmation: true }),
    ).toEqual({ session: null, requiresEmailConfirmation: true });
  });

  it("parses /me and drops malformed memberships", () => {
    const account = parseAccountSnapshot({
      user: { id: "u1", email: "a@b.co" },
      profile: { id: "u1", fullName: "Founder One", phone: null, avatarUrl: null },
      memberships: [
        {
          businessId: "b1",
          businessName: "AKA LOZI",
          businessSlug: "aka-lozi",
          businessStatus: "active",
          role: "partner",
          ownershipShares: 1,
          ownershipPercentage: 33.33,
          joinedAt: "2026-01-01T00:00:00.000Z",
        },
        { businessId: "b2", businessName: "Bad", role: "superuser" },
      ],
    });
    expect(account.user).toEqual({ id: "u1", email: "a@b.co" });
    expect(account.profile?.fullName).toBe("Founder One");
    expect(account.memberships).toHaveLength(1);
    expect(account.memberships[0]?.role).toBe("partner");
  });

  it("rejects an account without a user id", () => {
    expect(() => parseAccountSnapshot({ user: {} })).toThrow(ApiClientError);
  });
});

describe("login validation", () => {
  it("requires a valid email and a password", () => {
    expect(validateLoginForm({ email: "", password: "" })).toEqual({
      email: "Email address is required.",
      password: "Password is required.",
    });
    expect(validateLoginForm({ email: "not-an-email", password: "x" }).email).toBe(
      "Enter a valid email address.",
    );
    expect(hasErrors(validateLoginForm({ email: " a@b.co ", password: "x" }))).toBe(false);
  });
});

describe("registration validation", () => {
  const valid = {
    fullName: "Founder One",
    email: "founder@example.com",
    phone: "",
    password: "longenough",
    confirmPassword: "longenough",
  };

  it("accepts a valid form with an empty optional phone", () => {
    expect(hasErrors(validateRegisterForm(valid))).toBe(false);
  });

  it("enforces the backend minimum password length (8)", () => {
    expect(
      validateRegisterForm({ ...valid, password: "short", confirmPassword: "short" }).password,
    ).toContain("at least 8");
  });

  it("requires full name, matching passwords and a plausible phone", () => {
    const errors = validateRegisterForm({
      ...valid,
      fullName: "   ",
      phone: "abc",
      confirmPassword: "different",
    });
    expect(errors.fullName).toBeDefined();
    expect(errors.phone).toBeDefined();
    expect(errors.confirmPassword).toBe("Passwords do not match.");
  });
});

describe("server error mapping", () => {
  it("maps zod fieldErrors from VALIDATION_ERROR details", () => {
    const error = new ApiClientError("Invalid request payload", "VALIDATION_ERROR", 400, {
      details: { fieldErrors: { password: ["Password must be at least 8 characters"] } },
    });
    expect(serverFieldErrors(error, ["email", "password"] as const)).toEqual({
      password: "Password must be at least 8 characters",
    });
  });

  it("gives clear messages for known auth failures", () => {
    expect(
      describeAuthError(new ApiClientError("Invalid login credentials", "AUTH_BAD_REQUEST", 400), "login"),
    ).toContain("Incorrect email or password");
    expect(
      describeAuthError(new ApiClientError("User already registered", "USER_ALREADY_EXISTS", 409), "register"),
    ).toContain("already exists");
    expect(
      describeAuthError(new ApiClientError("x", "NETWORK_ERROR", null), "login"),
    ).toBe("x");
    expect(
      describeAuthError(new ApiClientError("boom", "INTERNAL_ERROR", 500), "login"),
    ).toContain("server encountered a problem");
  });
});
