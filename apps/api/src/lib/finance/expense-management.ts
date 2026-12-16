import { and, desc, eq } from "drizzle-orm";
import { db } from "@/db";
import {
  chartOfAccounts,
  expenseApprovalRounds,
  expenseCategories,
  expenseItems,
  expenses,
  financialAccounts,
} from "@/db/schema";
import {
  requireActiveMember,
  requireBusinessPermission,
  writeAuditLog,
  type AuthenticatedContext,
} from "@/lib/auth/authorization";
import { FINANCE_DEFAULTS, type FinancialAccountType } from "@/lib/finance/constants";
import { calculateExpenseLineTotal } from "@/lib/finance/money";

export async function createFinancialAccount(
  actor: AuthenticatedContext,
  input: {
    businessId: string;
    name: string;
    accountType: FinancialAccountType;
    openingBalance: string;
    ledgerAccountId?: string | null;
  },
) {
  return db.transaction(async (tx) => {
    await requireBusinessPermission(actor, input.businessId, "finance.manage", tx);

    if (input.ledgerAccountId) {
      const [coa] = await tx
        .select({ id: chartOfAccounts.id })
        .from(chartOfAccounts)
        .where(
          and(
            eq(chartOfAccounts.id, input.ledgerAccountId),
            eq(chartOfAccounts.businessId, input.businessId),
          ),
        )
        .limit(1);
      if (!coa) {
        throw new Error("Not found: ledger account not found in this business");
      }
    }

    const [created] = await tx
      .insert(financialAccounts)
      .values({
        businessId: input.businessId,
        name: input.name,
        accountType: input.accountType,
        currency: FINANCE_DEFAULTS.currency,
        openingBalance: input.openingBalance,
        ledgerAccountId: input.ledgerAccountId ?? null,
        isActive: true,
      })
      .returning();

    await writeAuditLog(
      actor,
      {
        businessId: input.businessId,
        action: "financial_account.created",
        entityType: "financial_account",
        entityId: created.id,
        newValues: {
          name: created.name,
          accountType: created.accountType,
          currency: created.currency,
          openingBalance: created.openingBalance,
          ledgerAccountId: created.ledgerAccountId,
        },
      },
      tx,
    );

    return created;
  });
}

export async function listFinancialAccounts(
  actor: AuthenticatedContext,
  businessId: string,
) {
  await requireBusinessPermission(actor, businessId, "finance.view");
  return db
    .select()
    .from(financialAccounts)
    .where(eq(financialAccounts.businessId, businessId))
    .orderBy(financialAccounts.name);
}

export async function getFinancialAccount(
  actor: AuthenticatedContext,
  businessId: string,
  accountId: string,
) {
  await requireBusinessPermission(actor, businessId, "finance.view");
  const [account] = await db
    .select()
    .from(financialAccounts)
    .where(
      and(
        eq(financialAccounts.id, accountId),
        eq(financialAccounts.businessId, businessId),
      ),
    )
    .limit(1);

  if (!account) {
    throw new Error("Not found: financial account not found");
  }
  return account;
}

export async function updateFinancialAccount(
  actor: AuthenticatedContext,
  input: {
    businessId: string;
    accountId: string;
    name?: string;
    isActive?: boolean;
    ledgerAccountId?: string | null;
  },
) {
  return db.transaction(async (tx) => {
    await requireBusinessPermission(actor, input.businessId, "finance.manage", tx);

    const [existing] = await tx
      .select()
      .from(financialAccounts)
      .where(
        and(
          eq(financialAccounts.id, input.accountId),
          eq(financialAccounts.businessId, input.businessId),
        ),
      )
      .for("update");

    if (!existing) {
      throw new Error("Not found: financial account not found");
    }

    if (input.ledgerAccountId) {
      const [coa] = await tx
        .select({ id: chartOfAccounts.id })
        .from(chartOfAccounts)
        .where(
          and(
            eq(chartOfAccounts.id, input.ledgerAccountId),
            eq(chartOfAccounts.businessId, input.businessId),
          ),
        )
        .limit(1);
      if (!coa) {
        throw new Error("Not found: ledger account not found in this business");
      }
    }

    const [updated] = await tx
      .update(financialAccounts)
      .set({
        ...(input.name !== undefined ? { name: input.name } : {}),
        ...(input.isActive !== undefined ? { isActive: input.isActive } : {}),
        ...(input.ledgerAccountId !== undefined
          ? { ledgerAccountId: input.ledgerAccountId }
          : {}),
        updatedAt: new Date(),
      })
      .where(
        and(
          eq(financialAccounts.id, input.accountId),
          eq(financialAccounts.businessId, input.businessId),
        ),
      )
      .returning();

    await writeAuditLog(
      actor,
      {
        businessId: input.businessId,
        action: "financial_account.updated",
        entityType: "financial_account",
        entityId: updated.id,
        oldValues: {
          name: existing.name,
          isActive: existing.isActive,
          ledgerAccountId: existing.ledgerAccountId,
        },
        newValues: {
          name: updated.name,
          isActive: updated.isActive,
          ledgerAccountId: updated.ledgerAccountId,
        },
      },
      tx,
    );

    return updated;
  });
}

export async function createExpenseCategory(
  actor: AuthenticatedContext,
  input: {
    businessId: string;
    name: string;
    description?: string | null;
    ledgerAccountId?: string | null;
  },
) {
  return db.transaction(async (tx) => {
    await requireBusinessPermission(actor, input.businessId, "finance.manage", tx);

    if (input.ledgerAccountId) {
      const [coa] = await tx
        .select({ id: chartOfAccounts.id })
        .from(chartOfAccounts)
        .where(
          and(
            eq(chartOfAccounts.id, input.ledgerAccountId),
            eq(chartOfAccounts.businessId, input.businessId),
          ),
        )
        .limit(1);
      if (!coa) {
        throw new Error("Not found: ledger account not found in this business");
      }
    }

    const [created] = await tx
      .insert(expenseCategories)
      .values({
        businessId: input.businessId,
        name: input.name,
        description: input.description ?? null,
        ledgerAccountId: input.ledgerAccountId ?? null,
        isActive: true,
      })
      .returning();

    await writeAuditLog(
      actor,
      {
        businessId: input.businessId,
        action: "expense_category.created",
        entityType: "expense_category",
        entityId: created.id,
        newValues: {
          name: created.name,
          description: created.description,
          ledgerAccountId: created.ledgerAccountId,
        },
      },
      tx,
    );

    return created;
  });
}

export async function listExpenseCategories(
  actor: AuthenticatedContext,
  businessId: string,
) {
  await requireActiveMember(actor, businessId);
  return db
    .select()
    .from(expenseCategories)
    .where(eq(expenseCategories.businessId, businessId))
    .orderBy(expenseCategories.name);
}

export async function updateExpenseCategory(
  actor: AuthenticatedContext,
  input: {
    businessId: string;
    categoryId: string;
    name?: string;
    description?: string | null;
    isActive?: boolean;
    ledgerAccountId?: string | null;
  },
) {
  return db.transaction(async (tx) => {
    await requireBusinessPermission(actor, input.businessId, "finance.manage", tx);

    const [existing] = await tx
      .select()
      .from(expenseCategories)
      .where(
        and(
          eq(expenseCategories.id, input.categoryId),
          eq(expenseCategories.businessId, input.businessId),
        ),
      )
      .for("update");

    if (!existing) {
      throw new Error("Not found: expense category not found");
    }

    const [updated] = await tx
      .update(expenseCategories)
      .set({
        ...(input.name !== undefined ? { name: input.name } : {}),
        ...(input.description !== undefined
          ? { description: input.description }
          : {}),
        ...(input.isActive !== undefined ? { isActive: input.isActive } : {}),
        ...(input.ledgerAccountId !== undefined
          ? { ledgerAccountId: input.ledgerAccountId }
          : {}),
        updatedAt: new Date(),
      })
      .where(
        and(
          eq(expenseCategories.id, input.categoryId),
          eq(expenseCategories.businessId, input.businessId),
        ),
      )
      .returning();

    await writeAuditLog(
      actor,
      {
        businessId: input.businessId,
        action: "expense_category.updated",
        entityType: "expense_category",
        entityId: updated.id,
        oldValues: {
          name: existing.name,
          description: existing.description,
          isActive: existing.isActive,
          ledgerAccountId: existing.ledgerAccountId,
        },
        newValues: {
          name: updated.name,
          description: updated.description,
          isActive: updated.isActive,
          ledgerAccountId: updated.ledgerAccountId,
        },
      },
      tx,
    );

    return updated;
  });
}

export async function createExpense(
  actor: AuthenticatedContext,
  input: {
    businessId: string;
    referenceNumber: string;
    description: string;
    categoryId: string;
    amount: string;
    expenseDate: string;
  },
) {
  return db.transaction(async (tx) => {
    await requireBusinessPermission(actor, input.businessId, "expenses.create", tx);

    const [category] = await tx
      .select()
      .from(expenseCategories)
      .where(
        and(
          eq(expenseCategories.id, input.categoryId),
          eq(expenseCategories.businessId, input.businessId),
          eq(expenseCategories.isActive, true),
        ),
      )
      .limit(1);

    if (!category) {
      throw new Error("Not found: active expense category not found");
    }

    let created;
    try {
      [created] = await tx
        .insert(expenses)
        .values({
          businessId: input.businessId,
          referenceNumber: input.referenceNumber,
          description: input.description,
          categoryId: input.categoryId,
          amount: input.amount,
          currency: FINANCE_DEFAULTS.currency,
          expenseDate: input.expenseDate,
          createdByUserId: actor.userId,
          status: "draft",
          revisionNumber: 1,
        })
        .returning();
    } catch (error) {
      if (
        typeof error === "object" &&
        error !== null &&
        "code" in error &&
        error.code === "23505"
      ) {
        throw new Error("Conflict: expense reference number already exists");
      }
      throw error;
    }

    await writeAuditLog(
      actor,
      {
        businessId: input.businessId,
        action: "expense.created",
        entityType: "expense",
        entityId: created.id,
        newValues: {
          referenceNumber: created.referenceNumber,
          description: created.description,
          categoryId: created.categoryId,
          amount: created.amount,
          currency: created.currency,
          expenseDate: created.expenseDate,
          status: created.status,
          revisionNumber: created.revisionNumber,
        },
      },
      tx,
    );

    return created;
  });
}

export async function listExpenses(
  actor: AuthenticatedContext,
  businessId: string,
) {
  const membership = await requireActiveMember(actor, businessId);
  const canViewAll =
    membership.role === "partner" ||
    membership.role === "manager" ||
    membership.role === "accountant";

  if (canViewAll) {
    return db
      .select()
      .from(expenses)
      .where(eq(expenses.businessId, businessId))
      .orderBy(desc(expenses.expenseDate), desc(expenses.createdAt));
  }

  return db
    .select()
    .from(expenses)
    .where(
      and(
        eq(expenses.businessId, businessId),
        eq(expenses.createdByUserId, actor.userId),
      ),
    )
    .orderBy(desc(expenses.expenseDate), desc(expenses.createdAt));
}

export async function getExpense(
  actor: AuthenticatedContext,
  businessId: string,
  expenseId: string,
) {
  const membership = await requireActiveMember(actor, businessId);
  const [expense] = await db
    .select()
    .from(expenses)
    .where(
      and(eq(expenses.id, expenseId), eq(expenses.businessId, businessId)),
    )
    .limit(1);

  if (!expense) {
    throw new Error("Not found: expense not found");
  }

  const canViewAll =
    membership.role === "partner" ||
    membership.role === "manager" ||
    membership.role === "accountant";

  if (!canViewAll && expense.createdByUserId !== actor.userId) {
    throw new Error("Forbidden: insufficient permission to view this expense");
  }

  return expense;
}

export async function updateExpense(
  actor: AuthenticatedContext,
  input: {
    businessId: string;
    expenseId: string;
    referenceNumber?: string;
    description?: string;
    categoryId?: string;
    amount?: string;
    expenseDate?: string;
  },
) {
  return db.transaction(async (tx) => {
    const membership = await requireBusinessPermission(
      actor,
      input.businessId,
      "expenses.create",
      tx,
    );

    const [existing] = await tx
      .select()
      .from(expenses)
      .where(
        and(
          eq(expenses.id, input.expenseId),
          eq(expenses.businessId, input.businessId),
        ),
      )
      .for("update");

    if (!existing) {
      throw new Error("Not found: expense not found");
    }

    if (membership.role === "staff" && existing.createdByUserId !== actor.userId) {
      throw new Error("Forbidden: staff can only edit their own draft expenses");
    }

    if (existing.status === "posted" || existing.status === "voided") {
      throw new Error("Conflict: posted or voided expenses cannot be modified");
    }

    if (input.categoryId) {
      const [category] = await tx
        .select({ id: expenseCategories.id })
        .from(expenseCategories)
        .where(
          and(
            eq(expenseCategories.id, input.categoryId),
            eq(expenseCategories.businessId, input.businessId),
            eq(expenseCategories.isActive, true),
          ),
        )
        .limit(1);
      if (!category) {
        throw new Error("Not found: active expense category not found");
      }
    }

    const [updated] = await tx
      .update(expenses)
      .set({
        ...(input.referenceNumber !== undefined
          ? { referenceNumber: input.referenceNumber }
          : {}),
        ...(input.description !== undefined
          ? { description: input.description }
          : {}),
        ...(input.categoryId !== undefined
          ? { categoryId: input.categoryId }
          : {}),
        ...(input.amount !== undefined ? { amount: input.amount } : {}),
        ...(input.expenseDate !== undefined
          ? { expenseDate: input.expenseDate }
          : {}),
        updatedAt: new Date(),
      })
      .where(
        and(
          eq(expenses.id, input.expenseId),
          eq(expenses.businessId, input.businessId),
        ),
      )
      .returning();

    if (updated.revisionNumber !== existing.revisionNumber) {
      await tx
        .update(expenseApprovalRounds)
        .set({
          status: "superseded",
          completedAt: new Date(),
        })
        .where(
          and(
            eq(expenseApprovalRounds.businessId, input.businessId),
            eq(expenseApprovalRounds.expenseId, input.expenseId),
            eq(expenseApprovalRounds.revisionNumber, existing.revisionNumber),
            eq(expenseApprovalRounds.status, "pending"),
          ),
        );
    }

    await writeAuditLog(
      actor,
      {
        businessId: input.businessId,
        action: "expense.updated",
        entityType: "expense",
        entityId: updated.id,
        oldValues: {
          referenceNumber: existing.referenceNumber,
          description: existing.description,
          categoryId: existing.categoryId,
          amount: existing.amount,
          expenseDate: existing.expenseDate,
          status: existing.status,
          revisionNumber: existing.revisionNumber,
        },
        newValues: {
          referenceNumber: updated.referenceNumber,
          description: updated.description,
          categoryId: updated.categoryId,
          amount: updated.amount,
          expenseDate: updated.expenseDate,
          status: updated.status,
          revisionNumber: updated.revisionNumber,
        },
      },
      tx,
    );

    return updated;
  });
}

export async function listExpenseItems(
  actor: AuthenticatedContext,
  businessId: string,
  expenseId: string,
) {
  await getExpense(actor, businessId, expenseId);
  return db
    .select()
    .from(expenseItems)
    .where(
      and(
        eq(expenseItems.businessId, businessId),
        eq(expenseItems.expenseId, expenseId),
      ),
    )
    .orderBy(expenseItems.createdAt);
}

export async function createExpenseItem(
  actor: AuthenticatedContext,
  input: {
    businessId: string;
    expenseId: string;
    description: string;
    quantity: string;
    unitCost: string;
  },
) {
  const totalCost = calculateExpenseLineTotal(input.quantity, input.unitCost);

  return db.transaction(async (tx) => {
    const membership = await requireBusinessPermission(
      actor,
      input.businessId,
      "expenses.create",
      tx,
    );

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

    if (membership.role === "staff" && expense.createdByUserId !== actor.userId) {
      throw new Error("Forbidden: staff can only add items to their own expenses");
    }

    if (expense.status !== "draft" && expense.status !== "rejected") {
      throw new Error(
        "Conflict: items can only be modified while expense is in draft or rejected status",
      );
    }

    const [created] = await tx
      .insert(expenseItems)
      .values({
        businessId: input.businessId,
        expenseId: input.expenseId,
        description: input.description,
        quantity: input.quantity,
        unitCost: input.unitCost,
        totalCost,
      })
      .returning();

    await writeAuditLog(
      actor,
      {
        businessId: input.businessId,
        action: "expense_item.created",
        entityType: "expense_item",
        entityId: created.id,
        newValues: {
          expenseId: created.expenseId,
          description: created.description,
          quantity: created.quantity,
          unitCost: created.unitCost,
          totalCost: created.totalCost,
        },
      },
      tx,
    );

    return created;
  });
}

export async function updateExpenseItem(
  actor: AuthenticatedContext,
  input: {
    businessId: string;
    expenseId: string;
    itemId: string;
    description?: string;
    quantity?: string;
    unitCost?: string;
  },
) {
  return db.transaction(async (tx) => {
    const membership = await requireBusinessPermission(
      actor,
      input.businessId,
      "expenses.create",
      tx,
    );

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

    if (membership.role === "staff" && expense.createdByUserId !== actor.userId) {
      throw new Error("Forbidden: staff can only update items on their own expenses");
    }

    if (expense.status !== "draft" && expense.status !== "rejected") {
      throw new Error(
        "Conflict: items can only be modified while expense is in draft or rejected status",
      );
    }

    const [existing] = await tx
      .select()
      .from(expenseItems)
      .where(
        and(
          eq(expenseItems.id, input.itemId),
          eq(expenseItems.expenseId, input.expenseId),
          eq(expenseItems.businessId, input.businessId),
        ),
      )
      .for("update");

    if (!existing) {
      throw new Error("Not found: expense item not found");
    }

    const nextQuantity = input.quantity ?? existing.quantity;
    const nextUnitCost = input.unitCost ?? existing.unitCost;
    const nextTotalCost = calculateExpenseLineTotal(nextQuantity, nextUnitCost);

    const [updated] = await tx
      .update(expenseItems)
      .set({
        ...(input.description !== undefined
          ? { description: input.description }
          : {}),
        quantity: nextQuantity,
        unitCost: nextUnitCost,
        totalCost: nextTotalCost,
        updatedAt: new Date(),
      })
      .where(
        and(
          eq(expenseItems.id, input.itemId),
          eq(expenseItems.expenseId, input.expenseId),
          eq(expenseItems.businessId, input.businessId),
        ),
      )
      .returning();

    await writeAuditLog(
      actor,
      {
        businessId: input.businessId,
        action: "expense_item.updated",
        entityType: "expense_item",
        entityId: updated.id,
        oldValues: {
          description: existing.description,
          quantity: existing.quantity,
          unitCost: existing.unitCost,
          totalCost: existing.totalCost,
        },
        newValues: {
          description: updated.description,
          quantity: updated.quantity,
          unitCost: updated.unitCost,
          totalCost: updated.totalCost,
        },
      },
      tx,
    );

    return updated;
  });
}

export async function deleteExpenseItem(
  actor: AuthenticatedContext,
  businessId: string,
  expenseId: string,
  itemId: string,
) {
  return db.transaction(async (tx) => {
    const membership = await requireBusinessPermission(
      actor,
      businessId,
      "expenses.create",
      tx,
    );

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

    if (membership.role === "staff" && expense.createdByUserId !== actor.userId) {
      throw new Error("Forbidden: staff can only delete items on their own expenses");
    }

    if (expense.status !== "draft" && expense.status !== "rejected") {
      throw new Error(
        "Conflict: items can only be deleted while expense is in draft or rejected status",
      );
    }

    const [deleted] = await tx
      .delete(expenseItems)
      .where(
        and(
          eq(expenseItems.id, itemId),
          eq(expenseItems.expenseId, expenseId),
          eq(expenseItems.businessId, businessId),
        ),
      )
      .returning();

    if (!deleted) {
      throw new Error("Not found: expense item not found");
    }

    await writeAuditLog(
      actor,
      {
        businessId,
        action: "expense_item.deleted",
        entityType: "expense_item",
        entityId: deleted.id,
        oldValues: {
          expenseId: deleted.expenseId,
          description: deleted.description,
          quantity: deleted.quantity,
          unitCost: deleted.unitCost,
          totalCost: deleted.totalCost,
        },
      },
      tx,
    );

    return { deleted: true, id: deleted.id };
  });
}
