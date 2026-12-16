import { and, asc, desc, eq, inArray, sql } from "drizzle-orm";
import { db } from "@/db";
import {
  businessMembers,
  businesses,
  expenseAllocations,
  expenseApprovals,
  expenseApprovalRounds,
  expenses,
  profiles,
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
import { createEqualExpenseAllocations } from "@/lib/finance/expense-accounting-rules";
import { recognizeApprovedExpenseInTransaction } from "@/lib/finance/expense-ledger";

type Transaction = Parameters<Parameters<typeof db.transaction>[0]>[0];
type FundingTreatment =
  | "company_funds"
  | "personal_funds"
  | "founder_loan"
  | "capital_contribution";

export interface ApprovalDecisionInput {
  businessId: string;
  expenseId: string;
  approvalRoundId: string;
  expenseRevisionNumber: number;
  decision: CompletedApprovalDecision;
  comment: string | null;
}

export async function setExpenseFundingTreatment(
  actor: AuthenticatedContext,
  businessId: string,
  expenseId: string,
  fundingTreatment: FundingTreatment,
) {
  return db.transaction(async (tx) => {
    await lockBusinessAndRequirePartner(tx, actor, businessId);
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
    if (expense.status === "posted" || expense.status === "voided") {
      throw new Error(
        "Conflict: posted or voided expenses cannot change funding treatment",
      );
    }
    if (expense.fundingTreatment === fundingTreatment) {
      return { expense, idempotent: true };
    }

    const [updatedExpense] = await tx
      .update(expenses)
      .set({ fundingTreatment, updatedAt: new Date() })
      .where(
        and(
          eq(expenses.id, expenseId),
          eq(expenses.businessId, businessId),
        ),
      )
      .returning();

    await writeAuditLog(
      actor,
      {
        businessId,
        action: "expense.funding_treatment_selected",
        entityType: "expense",
        entityId: expenseId,
        oldValues: {
          fundingTreatment: expense.fundingTreatment,
          revisionNumber: expense.revisionNumber,
          status: expense.status,
        },
        newValues: {
          fundingTreatment: updatedExpense.fundingTreatment,
          revisionNumber: updatedExpense.revisionNumber,
          status: updatedExpense.status,
        },
      },
      tx,
    );
    return { expense: updatedExpense, idempotent: false };
  });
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

    const existingKeys = idempotencyKey
      ? await tx
          .select()
          .from(expenseApprovalRounds)
          .where(
            and(
              eq(expenseApprovalRounds.businessId, businessId),
              eq(expenseApprovalRounds.submittedByUserId, actor.userId),
              eq(expenseApprovalRounds.idempotencyKey, idempotencyKey),
            ),
          )
          .limit(1)
      : [];
    const existingKey = existingKeys[0];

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
    if (existingKey) {
      if (existingKey.expenseId !== expenseId) {
        throw new Error(
          "Conflict: idempotency key was already used for another expense",
        );
      }
      if (
        existingKey.revisionNumber !== expense.revisionNumber ||
        existingKey.fundingTreatment !== expense.fundingTreatment
      ) {
        throw new Error(
          "Conflict: approval idempotency key was reused after the expense revision or funding treatment changed",
        );
      }
      return { approvalRound: existingKey, idempotent: true };
    }
    if (!expense.fundingTreatment) {
      throw new Error(
        "Conflict: set an explicit funding treatment before submitting for approval",
      );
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
      .orderBy(asc(businessMembers.userId))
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
        fundingTreatment: expense.fundingTreatment,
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

    const allocationRows = createEqualExpenseAllocations(
      expense.amount,
      founders.map((founder) => founder.userId),
    );
    const founderProfiles = await tx
      .select({ id: profiles.id, fullName: profiles.fullName })
      .from(profiles)
      .where(inArray(
        profiles.id,
        founders.map((founder) => founder.userId),
      ));
    const profileNameById = new Map(
      founderProfiles.map((profile) => [profile.id, profile.fullName]),
    );
    await tx.insert(expenseAllocations).values(
      allocationRows.map((allocation) => ({
        businessId,
        approvalRoundId: approvalRound.id,
        expenseId,
        expenseRevisionNumber: expense.revisionNumber,
        founderUserId: allocation.founderUserId,
        founderNameSnapshot:
          profileNameById.get(allocation.founderUserId) ?? null,
        allocationOrder: allocation.allocationOrder,
        allocationAmount: allocation.allocationAmount,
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
        newValues: {
          status: "pending_approval",
          fundingTreatment: expense.fundingTreatment,
        },
        metadata: {
          approvalRoundId: approvalRound.id,
          expenseRevision: expense.revisionNumber,
          requiredApprovals: 3,
          allocationSnapshot: allocationRows,
        },
      },
      tx,
    );

    return {
      approvalRound,
      allocations: allocationRows,
      idempotent: false,
    };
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
      !round.fundingTreatment ||
      expense.fundingTreatment !== round.fundingTreatment ||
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
      if (finalDecision === "approved") {
        await recognizeApprovedExpenseInTransaction(
          tx,
          actor,
          expense,
          round.id,
        );
      }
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
          fundingTreatment: round.fundingTreatment,
        },
        metadata: {
          approvalRoundId: round.id,
          expenseRevision: round.revisionNumber,
          fundingTreatment: round.fundingTreatment,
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
          newValues: {
            status: finalDecision,
            fundingTreatment: round.fundingTreatment,
          },
          metadata: {
            approvalRoundId: round.id,
            expenseRevision: round.revisionNumber,
            fundingTreatment: round.fundingTreatment,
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
  const allocations = await db
    .select()
    .from(expenseAllocations)
    .where(
      and(
        eq(expenseAllocations.businessId, businessId),
        eq(expenseAllocations.expenseId, expenseId),
        inArray(
          expenseAllocations.approvalRoundId,
          rounds.map((round) => round.id),
        ),
      ),
    )
    .orderBy(
      asc(expenseAllocations.expenseRevisionNumber),
      asc(expenseAllocations.allocationOrder),
    );

  return rounds.map((round) => ({
    ...round,
    approvals: approvals.filter(
      (approval) => approval.approvalRoundId === round.id,
    ),
    allocations: allocations.filter(
      (allocation) => allocation.approvalRoundId === round.id,
    ),
  }));
}

export async function getExpenseApprovalInbox(
  actor: AuthenticatedContext,
  businessId: string,
) {
  await requireBusinessRole(actor, businessId, ["partner"]);

  const inbox = await db
    .select({
      approvalId: expenseApprovals.id,
      approvalRoundId: expenseApprovalRounds.id,
      expenseId: expenses.id,
      referenceNumber: expenses.referenceNumber,
      description: expenses.description,
      amount: expenses.amount,
      currency: expenses.currency,
      fundingTreatment: expenseApprovalRounds.fundingTreatment,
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
  if (inbox.length === 0) {
    return [];
  }
  const allocations = await db
    .select()
    .from(expenseAllocations)
    .where(
      and(
        eq(expenseAllocations.businessId, businessId),
        inArray(
          expenseAllocations.approvalRoundId,
          inbox.map((item) => item.approvalRoundId),
        ),
      ),
    )
    .orderBy(
      asc(expenseAllocations.expenseRevisionNumber),
      asc(expenseAllocations.allocationOrder),
    );
  return inbox.map((item) => ({
    ...item,
    allocations: allocations.filter(
      (allocation) => allocation.approvalRoundId === item.approvalRoundId,
    ),
  }));
}
