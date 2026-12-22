import { createHash, randomInt } from "node:crypto";

/** Price as text with exactly two decimals, or throws. Prices must be above zero. */
export function normalizePrice(value: string): string {
  const trimmed = String(value).trim();
  if (!/^\d{1,12}(?:\.\d{1,2})?$/.test(trimmed)) {
    throw new Error("Conflict: enter a price in ETB with at most two decimals");
  }
  const [whole, fraction = ""] = trimmed.split(".");
  const normalized = `${BigInt(whole as string)}.${fraction.padEnd(2, "0")}`;
  if (normalized === "0.00") {
    throw new Error("Conflict: the price must be above zero");
  }
  return normalized;
}

export interface PriceRow {
  price: string;
  effectiveFrom: Date;
}

/** The price in force at `now`: the newest row that has already started. */
export function currentPrice<T extends PriceRow>(rows: readonly T[], now: Date = new Date()): T | null {
  let best: T | null = null;
  for (const row of rows) {
    if (row.effectiveFrom.getTime() > now.getTime()) continue;
    if (!best || row.effectiveFrom.getTime() >= best.effectiveFrom.getTime()) best = row;
  }
  return best;
}

export function cleanLabel(value: string, what: string, max: number): string {
  const cleaned = value.trim().replace(/\s+/g, " ");
  if (!cleaned || cleaned.length > max) {
    throw new Error(`Conflict: ${what} must be 1 to ${max} characters`);
  }
  return cleaned;
}

// ---------------------------------------------------------------- invitations

const CODE_ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";

/** A readable single-use code such as "AK-7QXM2-H9KDP". About 50 bits of randomness. */
export function generateInviteCode(): string {
  const part = () => Array.from({ length: 5 }, () => CODE_ALPHABET[randomInt(CODE_ALPHABET.length)]).join("");
  return `AK-${part()}-${part()}`;
}

/** Spaces, dashes and case are ignored, so people can type it loosely. */
export function normalizeInviteCode(code: string): string {
  return code.toUpperCase().replace(/[^A-Z0-9]/g, "");
}

export function hashInviteCode(code: string): string {
  return createHash("sha256").update(normalizeInviteCode(code)).digest("hex");
}

export type InviteStatus = "active" | "accepted" | "revoked" | "expired";

export function inviteStatus(
  invite: { acceptedAt: Date | null; revokedAt: Date | null; expiresAt: Date },
  now: Date = new Date(),
): InviteStatus {
  if (invite.acceptedAt) return "accepted";
  if (invite.revokedAt) return "revoked";
  if (invite.expiresAt.getTime() <= now.getTime()) return "expired";
  return "active";
}

// ------------------------------------------------------------------ lockout

export interface LimiterOptions {
  /** Wrong tries inside `windowMs` that cause a lockout. */
  maxFailures: number;
  windowMs: number;
  /** First lockout; each repeat is 4x longer, up to `maxLockMs`. */
  lockMs: number;
  maxLockMs: number;
}

interface LimiterEntry {
  failures: number[];
  lockedUntil: number;
  strikes: number;
}

/**
 * Temporary lockout after repeated wrong attempts. Kept in the server's memory:
 * it protects a running server and resets on restart (nobody but the operator
 * of the server can restart it).
 */
export class AttemptLimiter {
  private readonly entries = new Map<string, LimiterEntry>();
  private readonly options: LimiterOptions;
  constructor(options: LimiterOptions) {
    this.options = options;
  }

  /** Milliseconds left on a lockout, or 0 when the key may try. */
  retryAfterMs(key: string, now: number = Date.now()): number {
    const entry = this.entries.get(key);
    if (!entry) return 0;
    return Math.max(0, entry.lockedUntil - now);
  }

  recordFailure(key: string, now: number = Date.now()): void {
    const entry = this.entries.get(key) ?? { failures: [], lockedUntil: 0, strikes: 0 };
    entry.failures = entry.failures.filter((t) => now - t < this.options.windowMs);
    entry.failures.push(now);
    if (entry.failures.length >= this.options.maxFailures) {
      const lock = Math.min(this.options.lockMs * 4 ** entry.strikes, this.options.maxLockMs);
      entry.lockedUntil = now + lock;
      entry.strikes += 1;
      entry.failures = [];
    }
    this.entries.set(key, entry);
  }

  /** A correct attempt clears that key's slate (the global key is never reset). */
  reset(key: string): void {
    this.entries.delete(key);
  }
}

export function describeWait(ms: number): string {
  const minutes = Math.ceil(ms / 60000);
  if (minutes < 60) return `${minutes} minute${minutes === 1 ? "" : "s"}`;
  const hours = Math.ceil(minutes / 60);
  return `${hours} hour${hours === 1 ? "" : "s"}`;
}
