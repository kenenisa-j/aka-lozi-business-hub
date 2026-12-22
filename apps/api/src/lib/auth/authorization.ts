import { db } from "@/db";
import { auditLogs } from "@/db/schema";
import {
  requireActiveMember as requireActiveMemberWithExecutor,
  requireBusinessPermission as requireBusinessPermissionWithExecutor,
  requireBusinessRole as requireBusinessRoleWithExecutor,
  type ActiveMembership,
  type AuthenticatedContext,
  type DbExecutor,
  type MemberAccessOptions,
  type MemberRole,
} from "./authorization-core";

export type {
  ActiveMembership,
  AuthenticatedContext,
  DbExecutor,
  MemberAccessOptions,
  MemberRole,
};

/**
 * NOTE ON RLS & PRIVILEGED DB CONNECTIONS:
 * `db` connects via `DATABASE_URL` (typically a privileged PostgreSQL role that bypasses RLS).
 * Every API route and backend service MUST call these server-side authorization helpers
 * using a server-verified `actor.userId` (never from client-supplied request fields).
 */
export async function requireActiveMember(
  actor: AuthenticatedContext,
  businessId: string,
  executor: DbExecutor = db,
  options: MemberAccessOptions = {},
): Promise<ActiveMembership> {
  return requireActiveMemberWithExecutor(actor, businessId, executor, options);
}

export async function requireBusinessRole(
  actor: AuthenticatedContext,
  businessId: string,
  allowedRoles: readonly MemberRole[],
  executor: DbExecutor = db,
): Promise<ActiveMembership> {
  return requireBusinessRoleWithExecutor(
    actor,
    businessId,
    allowedRoles,
    executor,
  );
}

export async function requireBusinessPermission(
  actor: AuthenticatedContext,
  businessId: string,
  permissionKey: string,
  executor: DbExecutor = db,
  options: MemberAccessOptions = {},
): Promise<ActiveMembership> {
  return requireBusinessPermissionWithExecutor(
    actor,
    businessId,
    permissionKey,
    executor,
    options,
  );
}

export interface AuditLogInput {
  businessId: string;
  action: string;
  entityType: string;
  entityId: string;
  oldValues?: Record<string, unknown> | null;
  newValues?: Record<string, unknown> | null;
  metadata?: Record<string, unknown> | null;
}

/**
 * Appends an audit record deriving `actorUserId` and `requestId` strictly from
 * the authenticated server context. Accepts an optional transaction executor so
 * audit records are committed atomically with the operation they document.
 */
export async function writeAuditLog(
  actor: AuthenticatedContext,
  entry: AuditLogInput,
  executor: DbExecutor = db,
) {
  await executor.insert(auditLogs).values({
    businessId: entry.businessId,
    actorUserId: actor.userId,
    action: entry.action,
    entityType: entry.entityType,
    entityId: entry.entityId,
    oldValues: entry.oldValues ?? null,
    newValues: entry.newValues ?? null,
    metadata: entry.metadata ?? null,
    requestId: actor.requestId,
  });
}

/**
 * Validates that a set of active ownership shares sums to the expected total (3).
 */
export function assertTotalOwnershipShares(
  shares: readonly number[],
  expectedTotal = 3,
): void {
  if (shares.some((s) => !Number.isInteger(s) || s < 0)) {
    throw new Error("Ownership shares must be non-negative integers");
  }
  const total = shares.reduce((sum, s) => sum + s, 0);
  if (total !== expectedTotal) {
    throw new Error(
      `Ownership invariant violated: total shares must equal ${expectedTotal} (got ${total})`,
    );
  }
}

/**
 * Calculates display ownership percentage from exact integer shares.
 * Authoritative ownership is always stored as integer shares (e.g., 1 of 3).
 */
export function calculateOwnershipPercentage(
  shares: number,
  totalShares: number,
): number {
  if (shares < 0 || totalShares <= 0) {
    return 0;
  }
  return Number(((shares / totalShares) * 100).toFixed(2));
}
