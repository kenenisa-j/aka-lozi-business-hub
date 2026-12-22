import { ApiClientError } from "@/services/api-client";

/**
 * Client-side validation mirroring the backend zod schemas in
 * apps/api/src/app/api/auth/{login,register}/route.ts. The server remains the
 * source of truth; these checks only give faster, clearer feedback.
 */

export const PASSWORD_MIN_LENGTH = 8; // registerSchema: z.string().min(8)

// Pragmatic email check; the backend performs the authoritative validation.
const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export type FieldErrors<K extends string> = Partial<Record<K, string>>;

export interface LoginForm {
  email: string;
  password: string;
}

export interface RegisterForm {
  fullName: string;
  email: string;
  phone: string;
  password: string;
  confirmPassword: string;
}

export function validateEmail(raw: string): string | undefined {
  const email = raw.trim();
  if (!email) return "Email address is required.";
  if (!EMAIL_PATTERN.test(email)) return "Enter a valid email address.";
  return undefined;
}

export function validateLoginForm(form: LoginForm): FieldErrors<keyof LoginForm> {
  const errors: FieldErrors<keyof LoginForm> = {};
  const emailError = validateEmail(form.email);
  if (emailError) errors.email = emailError;
  if (form.password.length === 0) errors.password = "Password is required.";
  return errors;
}

export function validateRegisterForm(
  form: RegisterForm,
): FieldErrors<keyof RegisterForm> {
  const errors: FieldErrors<keyof RegisterForm> = {};

  if (!form.fullName.trim()) errors.fullName = "Full name is required.";

  const emailError = validateEmail(form.email);
  if (emailError) errors.email = emailError;

  const phone = form.phone.trim();
  if (phone && !/^\+?[0-9\s-]{7,20}$/.test(phone)) {
    errors.phone = "Enter a valid phone number or leave it empty.";
  }

  if (form.password.length < PASSWORD_MIN_LENGTH) {
    errors.password = `Password must be at least ${PASSWORD_MIN_LENGTH} characters.`;
  }

  if (form.confirmPassword !== form.password) {
    errors.confirmPassword = "Passwords do not match.";
  }

  return errors;
}

export function hasErrors(errors: Record<string, string | undefined>): boolean {
  return Object.values(errors).some(Boolean);
}

/**
 * Maps the backend VALIDATION_ERROR `details` (zod `flatten()` output:
 * `{ fieldErrors: { field: string[] } }`) onto known form fields.
 */
export function serverFieldErrors<K extends string>(
  error: unknown,
  fields: readonly K[],
): FieldErrors<K> {
  if (!(error instanceof ApiClientError) || error.code !== "VALIDATION_ERROR") {
    return {};
  }
  const details = error.details as { fieldErrors?: Record<string, unknown> } | undefined;
  const fieldErrors = details?.fieldErrors;
  if (!fieldErrors || typeof fieldErrors !== "object") {
    return {};
  }
  const result: FieldErrors<K> = {};
  for (const field of fields) {
    const messages = fieldErrors[field];
    if (Array.isArray(messages) && typeof messages[0] === "string") {
      result[field] = messages[0];
    }
  }
  return result;
}

/** User-facing message for auth failures, based on the verified backend codes. */
export function describeAuthError(error: unknown, action: "login" | "register"): string {
  if (!(error instanceof ApiClientError)) {
    return "Something went wrong. Please try again.";
  }
  if (error.isConnectivityError) {
    return error.message;
  }
  switch (error.code) {
    case "API_NOT_CONFIGURED":
      return error.message;
    case "RATE_LIMITED":
      return error.message;
    case "AUTH_BAD_REQUEST":
      // Supabase invalid_grant -> "Invalid login credentials", unconfirmed email, etc.
      return action === "login"
        ? "Incorrect email or password, or the email address is not yet confirmed."
        : error.message;
    case "USER_ALREADY_EXISTS":
      return "An account with this email already exists. Try signing in instead.";
    case "VALIDATION_ERROR":
      return "Please correct the highlighted fields.";
    case "AUTH_PROVIDER_ERROR":
      return "The authentication service is temporarily unavailable. Please try again shortly.";
    default:
      if (error.status !== null && error.status >= 500) {
        return "The server encountered a problem. Please try again shortly.";
      }
      return error.message;
  }
}
