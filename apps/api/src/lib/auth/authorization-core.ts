import { and, eq } from "drizzle-orm";
import { businessMembers, rolePermissions } from "../../db/schema.ts";
import type { db } from "@/db";

export type MemberRole =
  | "partner"
  | "manager"
  | "accountant"
  | "staff"
  | "sales_operator";
export type DbExecutor = Pick<typeof db, "select" | "insert">;

export interface AuthenticatedContext {
  userId: string;
  requestId: string;
}

export interface ActiveMembership {
  id: string;
  businessId: string;
  userId: string;
  role: MemberRole;
  ownershipShares: number;
}

/**
 * Sales operators may only use the endpoints that say so explicitly
 * (`allowSalesOperator: true`). Everything else, including every founder-side
 * endpoint that exists today or is added later, refuses them by default.
 */
export interface MemberAccessOptions {
  allowSalesOperator?: boolean;
}

export async function requireActiveMember(
  actor: AuthenticatedContext,
  businessId: string,
  executor: DbExecutor,
  options: MemberAccessOptions = {},
): Promise<ActiveMembership> {
  const rows = await executor
    .select({
      id: businessMembers.id,
      businessId: businessMembers.businessId,
      userId: businessMembers.userId,
      role: businessMembers.role,
      ownershipShares: businessMembers.ownershipShares,
    })
    .from(businessMembers)
    .where(
      and(
        eq(businessMembers.businessId, businessId),
        eq(businessMembers.userId, actor.userId),
        eq(businessMembers.status, "active"),
      ),
    )
    .limit(1);

  if (rows.length === 0) {
    throw new Error("Forbidden: active business membership required");
  }

  const membership = rows[0];
  if (membership.role === "sales_operator" && !options.allowSalesOperator) {
    throw new Error("Forbidden: not available for your role");
  }
  return membership;
}

export async function requireBusinessRole(
  actor: AuthenticatedContext,
  businessId: string,
  allowedRoles: readonly MemberRole[],
  executor: DbExecutor,
): Promise<ActiveMembership> {
  const membership = await requireActiveMember(actor, businessId, executor, {
    allowSalesOperator: allowedRoles.includes("sales_operator"),
  });
  if (!allowedRoles.includes(membership.role)) {
    throw new Error("Forbidden: insufficient role");
  }
  return membership;
}

export async function requireBusinessPermission(
  actor: AuthenticatedContext,
  businessId: string,
  permissionKey: string,
  executor: DbExecutor,
  options: MemberAccessOptions = {},
): Promise<ActiveMembership> {
  const membership = await requireActiveMember(actor, businessId, executor, options);
  const perms = await executor
    .select({ permissionKey: rolePermissions.permissionKey })
    .from(rolePermissions)
    .where(
      and(
        eq(rolePermissions.role, membership.role),
        eq(rolePermissions.permissionKey, permissionKey),
      ),
    )
    .limit(1);

  if (perms.length === 0) {
    throw new Error(`Forbidden: missing permission "${permissionKey}"`);
  }

  return membership;
}
