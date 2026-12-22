import { and, desc, eq } from "drizzle-orm";
import { db } from "@/db";
import { businessMembers, businesses, operatorInvites, profiles } from "@/db/schema";
import { ApiError } from "@/lib/auth/supabase-request";
import {
  requireBusinessRole,
  writeAuditLog,
  type AuthenticatedContext,
} from "@/lib/auth/authorization";
import {
  AttemptLimiter,
  describeWait,
  generateInviteCode,
  hashInviteCode,
  inviteStatus,
  normalizeInviteCode,
} from "./sales-rules";

/** Only partners (the three founders) invite or suspend a sales operator. */
const FOUNDER_ROLES = ["partner"] as const;
const INVITE_DAYS = 7;

// 5 wrong codes in 15 minutes locks that person out for 15 minutes, then 1 hour,
// then 4 hours... up to a day. A shared cap stops many accounts guessing together.
const userLimiter = new AttemptLimiter({
  maxFailures: 5,
  windowMs: 15 * 60 * 1000,
  lockMs: 15 * 60 * 1000,
  maxLockMs: 24 * 60 * 60 * 1000,
});
const globalLimiter = new AttemptLimiter({
  maxFailures: 60,
  windowMs: 15 * 60 * 1000,
  lockMs: 15 * 60 * 1000,
  maxLockMs: 60 * 60 * 1000,
});
const GLOBAL_KEY = "all";

/** Exposed for tests. */
export const inviteLimiters = { userLimiter, globalLimiter };

/**
 * Makes a single-use code. It is shown ONCE (only a hash is kept), so the
 * founder passes it to the operator directly.
 */
export async function createOperatorInvite(
  actor: AuthenticatedContext,
  input: { businessId: string; label?: string | null },
) {
  await requireBusinessRole(actor, input.businessId, FOUNDER_ROLES);
  const label = input.label?.trim().slice(0, 80) || null;
  const code = generateInviteCode();
  const expiresAt = new Date(Date.now() + INVITE_DAYS * 24 * 60 * 60 * 1000);

  return db.transaction(async (tx) => {
    const [invite] = await tx
      .insert(operatorInvites)
      .values({
        businessId: input.businessId,
        label,
        codeHash: hashInviteCode(code),
        codeHint: normalizeInviteCode(code).slice(-3),
        createdByUserId: actor.userId,
        expiresAt,
      })
      .returning();
    await writeAuditLog(
      actor,
      {
        businessId: input.businessId,
        action: "sales.operator_invited",
        entityType: "operator_invite",
        entityId: invite.id,
        newValues: { label, expiresAt: expiresAt.toISOString() },
      },
      tx,
    );
    return { inviteId: invite.id, code, expiresAt };
  });
}

export async function listOperatorInvites(actor: AuthenticatedContext, businessId: string) {
  await requireBusinessRole(actor, businessId, FOUNDER_ROLES);
  const rows = await db
    .select()
    .from(operatorInvites)
    .where(eq(operatorInvites.businessId, businessId))
    .orderBy(desc(operatorInvites.createdAt))
    .limit(50);
  return {
    invites: rows.map((r) => ({
      id: r.id,
      label: r.label,
      codeHint: r.codeHint,
      status: inviteStatus(r),
      expiresAt: r.expiresAt,
      createdAt: r.createdAt,
      acceptedAt: r.acceptedAt,
    })),
  };
}

export async function revokeOperatorInvite(
  actor: AuthenticatedContext,
  input: { businessId: string; inviteId: string },
) {
  await requireBusinessRole(actor, input.businessId, FOUNDER_ROLES);
  return db.transaction(async (tx) => {
    const [invite] = await tx
      .select()
      .from(operatorInvites)
      .where(
        and(
          eq(operatorInvites.id, input.inviteId),
          eq(operatorInvites.businessId, input.businessId),
        ),
      )
      .for("update")
      .limit(1);
    if (!invite) throw new Error("Not found: invitation not found");
    if (invite.acceptedAt) throw new Error("Conflict: this invitation was already used");
    if (!invite.revokedAt) {
      await tx
        .update(operatorInvites)
        .set({ revokedAt: new Date() })
        .where(eq(operatorInvites.id, invite.id));
      await writeAuditLog(
        actor,
        {
          businessId: input.businessId,
          action: "sales.operator_invite_revoked",
          entityType: "operator_invite",
          entityId: invite.id,
        },
        tx,
      );
    }
    return { inviteId: invite.id, status: "revoked" as const };
  });
}

/**
 * The signed-in person enters a code and becomes the business's sales operator.
 * Single use. Not business-scoped, because the code itself says which business.
 */
export async function acceptOperatorInvite(actor: AuthenticatedContext, input: { code: string }) {
  const wait = Math.max(userLimiter.retryAfterMs(actor.userId), globalLimiter.retryAfterMs(GLOBAL_KEY));
  if (wait > 0) {
    throw new ApiError(`Too many wrong codes. Try again in ${describeWait(wait)}.`, 429);
  }
  try {
    const result = await acceptOperatorInviteUnlimited(actor, input);
    userLimiter.reset(actor.userId);
    return result;
  } catch (error) {
    if (error instanceof Error && error.message.startsWith("Conflict: that code")) {
      userLimiter.recordFailure(actor.userId);
      globalLimiter.recordFailure(GLOBAL_KEY);
    }
    throw error;
  }
}

async function acceptOperatorInviteUnlimited(actor: AuthenticatedContext, input: { code: string }) {
  const normalized = normalizeInviteCode(input.code);
  if (normalized.length < 8) {
    throw new Error("Conflict: that code is not valid");
  }
  const codeHash = hashInviteCode(input.code);

  return db.transaction(async (tx) => {
    const [invite] = await tx
      .select()
      .from(operatorInvites)
      .where(eq(operatorInvites.codeHash, codeHash))
      .for("update")
      .limit(1);
    // The same answer for unknown, used, revoked and expired codes, so a
    // guess teaches nothing.
    if (!invite || inviteStatus(invite) !== "active") {
      throw new Error("Conflict: that code is not valid or has expired");
    }

    const [existing] = await tx
      .select({ id: businessMembers.id, status: businessMembers.status })
      .from(businessMembers)
      .where(
        and(
          eq(businessMembers.businessId, invite.businessId),
          eq(businessMembers.userId, actor.userId),
        ),
      )
      .limit(1);
    if (existing) {
      throw new Error("Conflict: you already belong to this business");
    }

    await tx.insert(businessMembers).values({
      businessId: invite.businessId,
      userId: actor.userId,
      role: "sales_operator",
      ownershipShares: 0,
      status: "active",
      invitedBy: invite.createdByUserId,
      joinedAt: new Date(),
    });
    await tx
      .update(operatorInvites)
      .set({ acceptedAt: new Date(), acceptedByUserId: actor.userId })
      .where(eq(operatorInvites.id, invite.id));
    await writeAuditLog(
      actor,
      {
        businessId: invite.businessId,
        action: "sales.operator_joined",
        entityType: "operator_invite",
        entityId: invite.id,
        newValues: { userId: actor.userId },
      },
      tx,
    );
    const [business] = await tx
      .select({ id: businesses.id, name: businesses.name })
      .from(businesses)
      .where(eq(businesses.id, invite.businessId))
      .limit(1);
    return { businessId: invite.businessId, businessName: business?.name ?? null };
  });
}

export async function listSalesOperators(actor: AuthenticatedContext, businessId: string) {
  await requireBusinessRole(actor, businessId, FOUNDER_ROLES);
  const rows = await db
    .select({
      userId: businessMembers.userId,
      fullName: profiles.fullName,
      status: businessMembers.status,
      joinedAt: businessMembers.joinedAt,
    })
    .from(businessMembers)
    .innerJoin(profiles, eq(profiles.id, businessMembers.userId))
    .where(
      and(eq(businessMembers.businessId, businessId), eq(businessMembers.role, "sales_operator")),
    );
  return { operators: rows };
}

/** Suspend or restore an operator. Nothing is deleted; history stays. */
export async function setOperatorStatus(
  actor: AuthenticatedContext,
  input: { businessId: string; userId: string; status: "active" | "suspended" },
) {
  await requireBusinessRole(actor, input.businessId, FOUNDER_ROLES);
  return db.transaction(async (tx) => {
    const [member] = await tx
      .select({ id: businessMembers.id, status: businessMembers.status })
      .from(businessMembers)
      .where(
        and(
          eq(businessMembers.businessId, input.businessId),
          eq(businessMembers.userId, input.userId),
          eq(businessMembers.role, "sales_operator"),
        ),
      )
      .for("update")
      .limit(1);
    if (!member) throw new Error("Not found: sales operator not found");
    if (member.status !== input.status) {
      await tx
        .update(businessMembers)
        .set({ status: input.status })
        .where(eq(businessMembers.id, member.id));
      await writeAuditLog(
        actor,
        {
          businessId: input.businessId,
          action: "sales.operator_status_changed",
          entityType: "business_member",
          entityId: member.id,
          oldValues: { status: member.status },
          newValues: { status: input.status },
        },
        tx,
      );
    }
    return { userId: input.userId, status: input.status };
  });
}
