import { ApiClientError } from "@/services/api-client";
import { SessionExpiredError } from "@/features/auth/session-manager";
import { isPositiveMoney, MONEY_INPUT_PATTERN, normalizeAmountInput } from "@/lib/decimal";

/**
 * Client-side checks mirroring createExpenseSchema / updateExpenseSchema in
 * apps/api/src/app/api/v1/businesses/[businessId]/expenses. The server stays
 * authoritative; these give immediate feedback.
 */

export interface ExpenseFormValues {
  referenceNumber: string;
  description: string;
  amount: string;
  expenseDate: string;
}

export type ExpenseFormField = keyof ExpenseFormValues | "categoryId";
export type ExpenseFormErrors = Partial<Record<ExpenseFormField, string>>;

const DATE_PATTERN = /^(\d{4})-(\d{2})-(\d{2})$/;

export function isValidIsoDate(value: string): boolean {
  const match = DATE_PATTERN.exec(value);
  if (!match) return false;
  const [, y, m, d] = match;
  const date = new Date(Date.UTC(Number(y), Number(m) - 1, Number(d)));
  return (
    date.getUTCFullYear() === Number(y) &&
    date.getUTCMonth() === Number(m) - 1 &&
    date.getUTCDate() === Number(d)
  );
}

export function validateExpenseForm(
  values: ExpenseFormValues,
  categoryId: string | null,
): ExpenseFormErrors {
  const errors: ExpenseFormErrors = {};

  const description = values.description.trim();
  if (!description) errors.description = "Description is required.";
  else if (description.length > 2000) errors.description = "Use 2000 characters or fewer.";

  const reference = values.referenceNumber.trim();
  if (!reference) errors.referenceNumber = "Reference number is required.";
  else if (reference.length > 120) errors.referenceNumber = "Use 120 characters or fewer.";

  const amount = normalizeAmountInput(values.amount);
  if (!amount) errors.amount = "Amount is required.";
  else if (!MONEY_INPUT_PATTERN.test(amount)) {
    errors.amount = "Enter a number with up to 2 decimal places.";
  } else if (!isPositiveMoney(amount)) errors.amount = "Amount must be greater than zero.";

  if (!values.expenseDate.trim()) errors.expenseDate = "Expense date is required.";
  else if (!isValidIsoDate(values.expenseDate.trim())) {
    errors.expenseDate = "Use the format YYYY-MM-DD.";
  }

  if (!categoryId) errors.categoryId = "Select a category.";

  return errors;
}

/** Today's local date as YYYY-MM-DD. */
export function todayIsoDate(now: Date = new Date()): string {
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, "0");
  const d = String(now.getDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}

function randomToken(length: number): string {
  const alphabet = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
  let out = "";
  for (let i = 0; i < length; i += 1) {
    out += alphabet[Math.floor(Math.random() * alphabet.length)] ?? "X";
  }
  return out;
}

/**
 * Suggested reference number, e.g. "EXP-20261217-K7QM". It is only a
 * suggestion shown in an editable field; uniqueness is enforced by the server
 * (409 "expense reference number already exists").
 */
export function suggestReferenceNumber(now: Date = new Date()): string {
  return `EXP-${todayIsoDate(now).replace(/-/g, "")}-${randomToken(4)}`;
}

/** Idempotency key for POST .../submit (≤ 200 chars). Not a security token. */
export function newIdempotencyKey(now: Date = new Date()): string {
  return `mobile-${now.getTime().toString(36)}-${randomToken(12)}`;
}

/**
 * Maps a v1 400 response (`{ error, details: zod.flatten() }`) to form fields.
 */
export function expenseFieldErrorsFromServer(error: unknown): ExpenseFormErrors {
  if (!(error instanceof ApiClientError) || error.status !== 400) return {};
  const details = error.details as { fieldErrors?: Record<string, unknown> } | undefined;
  const fieldErrors = details?.fieldErrors;
  if (!fieldErrors || typeof fieldErrors !== "object") return {};
  const result: ExpenseFormErrors = {};
  const fields: ExpenseFormField[] = [
    "referenceNumber",
    "description",
    "amount",
    "expenseDate",
    "categoryId",
  ];
  for (const field of fields) {
    const messages = fieldErrors[field];
    if (Array.isArray(messages) && typeof messages[0] === "string") {
      result[field] = messages[0];
    }
  }
  return result;
}

/** Removes the backend's "Conflict: " / "Forbidden: " / "Not found: " prefixes. */
function cleanServerMessage(message: string): string {
  const cleaned = message.replace(/^(Conflict|Forbidden|Not found):\s*/i, "");
  return cleaned.charAt(0).toUpperCase() + cleaned.slice(1);
}

/** User-facing text for an expense API failure, based on the real backend messages. */
export function describeExpenseError(error: unknown): string {
  if (error instanceof SessionExpiredError) return error.message;
  if (!(error instanceof ApiClientError)) {
    if (
      error instanceof Error &&
      (error.name === "InvalidPayloadError" || error.name === "DraftError")
    ) {
      return error.message;
    }
    return "Something went wrong. Please try again.";
  }
  if (error.isConnectivityError) {
    return "You're offline or AKA LOZI can't be reached. Check your connection and try again.";
  }
  if (error.code === "RATE_LIMITED") return error.message;
  if (error.status === 403) {
    return "Your role in this business doesn't allow this action.";
  }
  if (error.status === 400 && error.message === "Request validation failed") {
    return "Please correct the highlighted fields.";
  }
  if (error.status !== null && error.status >= 500) {
    return "AKA LOZI had a problem. Please try again shortly.";
  }
  if (/exactly three active one-share partners/i.test(error.message)) {
    return "Submission requires exactly three active founding partners (one share each), and the expense creator must be one of them. This business doesn't meet that rule yet.";
  }
  return cleanServerMessage(error.message);
}
