import { and, desc, eq, inArray, sql } from "drizzle-orm";
import { db } from "@/db";
import {
  businessMembers,
  businesses,
  expenseApprovals,
  expenseApprovalRounds,
  expenses,
} from "@/db/schema";
import {
  requireBusinessRole,
  writeAuditLog,
  type AuthenticatedContext,
} from "@/lib/auth/authorization";
import {
  isIdenticalApprovalDecision,
  resolveApprovalRoundDecision,
  type CompletedApprovalDecision,
} from "@/lib/finance/approval-rules";

type Transaction = Parameters<Parameters<typeof db.transaction>[0]>[0];
export interface ApprovalDecisionInput {
  businessId: string;
  expenseId: string;
  approvalRoundId: string;
  expenseRevisionNumber: number;
  decision: CompletedApprovalDecision;
  comment: string | null;
}

async function lockBusinessAndRequirePartner(
  tx: Transaction,
  actor: AuthenticatedContext,
  businessId: string,
) {
  const [business] = await tx
    .select({ id: businesses.id })
    .from(businesses)
    .where(eq(businesses.id, businessId))
    .for("update");

  if (!business) {
    throw new Error("Not found: business not found");
  }

  await requireBusinessRole(actor, businessId, ["partner"], tx);
}

export async function submitExpenseForApproval(
  actor: AuthenticatedContext,
  businessId: string,
  expenseId: string,
  idempotencyKey: string | null,
) {
  return db.transaction(async (tx) => {
    await lockBusinessAndRequirePartner(tx, actor, businessId);

    if (idempotencyKey) {
      const [existingKey] = await tx
        .select()
        .from(expenseApprovalRounds)
        .where(
          and(
            eq(expenseApprovalRounds.businessId, businessId),
            eq(expenseApprovalRounds.submittedByUserId, actor.userId),
            eq(expenseApprovalRounds.idempotencyKey, idempotencyKey),
          ),
        )
        .limit(1);

      if (existingKey) {
        if (existingKey.expenseId !== expenseId) {
          throw new Error(
            "Conflict: idempotency key was already used for another expense",
          );
        }
        return { approvalRound: existingKey, idempotent: true };
      }
    }

    const [expense] = await tx
      .select()
      .from(expenses)
      .where(
        and(eq(expenses.id, expenseId), eq(expenses.businessId, businessId)),
      )
      .for("update");

    if (!expense) {
      throw new Error("Not found: expense not found");
    }

    if (expense.status === "pending_approval") {
      const [existingRound] = await tx
        .select()
        .from(expenseApprovalRounds)
        .where(
          and(
            eq(expenseApprovalRounds.businessId, businessId),
            eq(expenseApprovalRounds.expenseId, expenseId),
            eq(expenseApprovalRounds.revisionNumber, expense.revisionNumber),
            eq(expenseApprovalRounds.status, "pending"),
          ),
        )
        .limit(1);
      if (existingRound) {
        return { approvalRound: existingRound, idempotent: true };
      }
    }

    if (expense.status === "approved" || expense.status === "rejected") {
      const [completedRound] = await tx
        .select()
        .from(expenseApprovalRounds)
        .where(
          and(
            eq(expenseApprovalRounds.businessId, businessId),
            eq(expenseApprovalRounds.expenseId, expenseId),
            eq(expenseApprovalRounds.revisionNumber, expense.revisionNumber),
            eq(expenseApprovalRounds.submittedByUserId, actor.userId),
            eq(expenseApprovalRounds.status, expense.status),
          ),
        )
        .limit(1);
      if (completedRound) {
        return { approvalRound: completedRound, idempotent: true };
      }
    }

    if (expense.status !== "draft") {
      throw new Error("Conflict: only draft expenses can be submitted");
    }

    const existingRevision = await tx
      .select({ id: expenseApprovalRounds.id })
      .from(expenseApprovalRounds)
      .where(
        and(
          eq(expenseApprovalRounds.businessId, businessId),
          eq(expenseApprovalRounds.expenseId, expenseId),
          eq(expenseApprovalRounds.revisionNumber, expense.revisionNumber),
        ),
      )
      .limit(1);
    if (existingRevision.length > 0) {
      throw new Error(
        "Conflict: this expense revision already has an approval round",
      );
    }

    const founders = await tx
      .select({
        userId: businessMembers.userId,
        role: businessMembers.role,
        ownershipShares: businessMembers.ownershipShares,
      })
      .from(businessMembers)
      .where(
        and(
          eq(businessMembers.businessId, businessId),
          eq(businessMembers.status, "active"),
          eq(businessMembers.role, "partner"),
        ),
      )
      .for("update");

    if (
      founders.length !== 3 ||
      founders.some(
        (founder) =>
          founder.role !== "partner" || founder.ownershipShares !== 1,
      ) ||
      !founders.some((founder) => founder.userId === expense.createdByUserId)
    ) {
      throw new Error(
        "Conflict: the expense creator and exactly three active one-share partners are required",
      );
    }

    const now = new Date();
    const [approvalRound] = await tx
      .insert(expenseApprovalRounds)
      .values({
        businessId,
        expenseId,
        revisionNumber: expense.revisionNumber,
        submittedByUserId: actor.userId,
        idempotencyKey,
        submittedAt: now,
      })
      .returning();

    await tx.insert(expenseApprovals).values(
      founders.map((founder) => ({
        businessId,
        approvalRoundId: approvalRound.id,
        expenseId,
        expenseRevisionNumber: expense.revisionNumber,
        founderUserId: founder.userId,
      })),
    );

    await tx
      .update(expenses)
      .set({ status: "pending_approval", updatedAt: now })
      .where(
        and(
          eq(expenses.id, expenseId),
          eq(expenses.businessId, businessId),
          eq(expenses.status, "draft"),
          eq(expenses.revisionNumber, expense.revisionNumber),
        ),
      );

    await writeAuditLog(
      actor,
      {
        businessId,
        action: "expense.submitted_for_approval",
        entityType: "expense",
        entityId: expenseId,
        oldValues: { status: expense.status },
        newValues: { status: "pending_approval" },
        metadata: {
          approvalRoundId: approvalRound.id,
          expenseRevision: expense.revisionNumber,
          requiredApprovals: 3,
        },
      },
      tx,
    );

    return { approvalRound, idempotent: false };
  });
}

export async function decideExpenseApproval(
  actor: AuthenticatedContext,
  input: ApprovalDecisionInput,
) {
  return db.transaction(async (tx) => {
    await lockBusinessAndRequirePartner(tx, actor, input.businessId);

    const [expense] = await tx
      .select()
      .from(expenses)
      .where(
        and(
          eq(expenses.id, input.expenseId),
          eq(expenses.businessId, input.businessId),
        ),
      )
      .for("update");
    if (!expense) {
      throw new Error("Not found: expense not found");
    }

    const [round] = await tx
      .select()
      .from(expenseApprovalRounds)
      .where(
        and(
          eq(expenseApprovalRounds.id, input.approvalRoundId),
          eq(expenseApprovalRounds.businessId, input.businessId),
          eq(expenseApprovalRounds.expenseId, input.expenseId),
          eq(
            expenseApprovalRounds.revisionNumber,
            input.expenseRevisionNumber,
          ),
        ),
      )
      .for("update");

    if (!round) {
      throw new Error("Conflict: approval round does not match this expense");
    }

    const [approval] = await tx
      .select()
      .from(expenseApprovals)
      .where(
        and(
          eq(expenseApprovals.approvalRoundId, round.id),
          eq(expenseApprovals.businessId, input.businessId),
          eq(expenseApprovals.founderUserId, actor.userId),
        ),
      )
      .for("update");

    if (!approval) {
      throw new Error(
        "Forbidden: this founder has no approval record for the round",
      );
    }

    if (approval.decision !== "pending") {
      if (isIdenticalApprovalDecision(
        approval.decision,
        approval.comment,
        input.decision,
        input.comment,
      )) {
        return {
          approval,
          approvalRound: round,
          expenseStatus: expense.status,
          idempotent: true,
        };
      }
      throw new Error("Conflict: this approval decision is already complete");
    }

    if (
      round.status !== "pending" ||
      expense.status !== "pending_approval" ||
      expense.revisionNumber !== round.revisionNumber ||
      approval.expenseRevisionNumber !== expense.revisionNumber
    ) {
      throw new Error("Conflict: approval request is stale");
    }

    const now = new Date();
    const [updatedApproval] = await tx
      .update(expenseApprovals)
      .set({
        decision: input.decision,
        comment: input.comment,
        decidedAt: now,
        updatedAt: now,
      })
      .where(
        and(
          eq(expenseApprovals.id, approval.id),
          eq(expenseApprovals.decision, "pending"),
        ),
      )
      .returning();

    const decisions = await tx
      .select({ decision: expenseApprovals.decision })
      .from(expenseApprovals)
      .where(eq(expenseApprovals.approvalRoundId, round.id));

    const finalDecision = resolveApprovalRoundDecision(
      decisions.map((row) => row.decision),
    );

    let updatedRound = round;
    let expenseStatus: "pending_approval" | "approved" | "rejected" =
      expense.status;
    if (finalDecision) {
      [updatedRound] = await tx
        .update(expenseApprovalRounds)
        .set({ status: finalDecision, completedAt: now })
        .where(
          and(
            eq(expenseApprovalRounds.id, round.id),
            eq(expenseApprovalRounds.status, "pending"),
          ),
        )
        .returning();

      expenseStatus = finalDecision;
      await tx
        .update(expenses)
        .set({ status: expenseStatus, updatedAt: now })
        .where(
          and(
            eq(expenses.id, input.expenseId),
            eq(expenses.businessId, input.businessId),
            eq(expenses.status, "pending_approval"),
            eq(expenses.revisionNumber, round.revisionNumber),
          ),
        );
    }

    await writeAuditLog(
      actor,
      {
        businessId: input.businessId,
        action: "expense.approval_decided",
        entityType: "expense",
        entityId: input.expenseId,
        newValues: {
          approvalDecision: input.decision,
          comment: input.comment,
        },
        metadata: {
          approvalRoundId: round.id,
          expenseRevision: round.revisionNumber,
          completed: finalDecision !== null,
        },
      },
      tx,
    );

    if (finalDecision) {
      await writeAuditLog(
        actor,
        {
          businessId: input.businessId,
          action: "expense.approval_round_completed",
          entityType: "expense",
          entityId: input.expenseId,
          newValues: { status: finalDecision },
          metadata: {
            approvalRoundId: round.id,
            expenseRevision: round.revisionNumber,
          },
        },
        tx,
      );

      await writeAuditLog(
        actor,
        {
          businessId: input.businessId,
          action: `expense.${finalDecision}`,
          entityType: "expense",
          entityId: input.expenseId,
          newValues: { status: finalDecision },
          metadata: {
            approvalRoundId: round.id,
            expenseRevision: round.revisionNumber,
          },
        },
        tx,
      );
    }

    return {
      approval: updatedApproval,
      approvalRound: updatedRound,
      expenseStatus,
      idempotent: false,
    };
  });
}

export async function getExpenseApprovalHistory(
  actor: AuthenticatedContext,
  businessId: string,
  expenseId: string,
) {
  await requireBusinessRole(actor, businessId, ["partner"]);
  const [expense] = await db
    .select({ id: expenses.id })
    .from(expenses)
    .where(
      and(eq(expenses.id, expenseId), eq(expenses.businessId, businessId)),
    )
    .limit(1);
  if (!expense) {
    throw new Error("Not found: expense not found");
  }

  const rounds = await db
    .select()
    .from(expenseApprovalRounds)
    .where(
      and(
        eq(expenseApprovalRounds.businessId, businessId),
        eq(expenseApprovalRounds.expenseId, expenseId),
      ),
    )
    .orderBy(desc(expenseApprovalRounds.revisionNumber));

  if (rounds.length === 0) {
    return [];
  }

  const approvals = await db
    .select()
    .from(expenseApprovals)
    .where(
      inArray(
        expenseApprovals.approvalRoundId,
        rounds.map((round) => round.id),
      ),
    );

  return rounds.map((round) => ({
    ...round,
    approvals: approvals.filter(
      (approval) => approval.approvalRoundId === round.id,
    ),
  }));
}

export async function getExpenseApprovalInbox(
  actor: AuthenticatedContext,
  businessId: string,
) {
  await requireBusinessRole(actor, businessId, ["partner"]);

  return db
    .select({
      approvalId: expenseApprovals.id,
      approvalRoundId: expenseApprovalRounds.id,
      expenseId: expenses.id,
      referenceNumber: expenses.referenceNumber,
      description: expenses.description,
      amount: expenses.amount,
      currency: expenses.currency,
      revisionNumber: expenseApprovalRounds.revisionNumber,
      submittedAt: expenseApprovalRounds.submittedAt,
      submittedByUserId: expenseApprovalRounds.submittedByUserId,
    })
    .from(expenseApprovals)
    .innerJoin(
      expenseApprovalRounds,
      eq(expenseApprovals.approvalRoundId, expenseApprovalRounds.id),
    )
    .innerJoin(
      expenses,
      and(
        eq(expenses.id, expenseApprovalRounds.expenseId),
        eq(expenses.businessId, expenseApprovalRounds.businessId),
      ),
    )
    .where(
      and(
        eq(expenseApprovals.businessId, businessId),
        eq(expenseApprovals.founderUserId, actor.userId),
        eq(expenseApprovals.decision, "pending"),
        eq(expenseApprovalRounds.status, "pending"),
        eq(expenses.status, "pending_approval"),
        sql`${expenses.revisionNumber} = ${expenseApprovalRounds.revisionNumber}`,
      ),
    )
    .orderBy(desc(expenseApprovalRounds.submittedAt));
}
