import { and, desc, eq, sql } from "drizzle-orm";
import { db } from "@/db";
import {
  businessMembers,
  expensePayments,
  expenses,
  financialAccounts,
} from "@/db/schema";
import {
  requireActiveMember,
  requireBusinessPermission,
  requireBusinessRole,
  writeAuditLog,
  type AuthenticatedContext,
} from "@/lib/auth/authorization";
import {
  parseDecimalToScaledBigInt,
  formatScaledBigIntToDecimal,
  sumMonetaryAmounts,
} from "@/lib/finance/money";
import {
  calculateReimbursementSummary,
  formatReimbursementSummary,
} from "@/lib/finance/reimbursements";

type Transaction = Parameters<Parameters<typeof db.transaction>[0]>[0];

export interface CreateExpensePaymentInput {
  businessId: string;
  expenseId: string;
  financialAccountId: string | null;
  paymentSource: "company_account" | "personal_funds";
  paymentMethod: "cash" | "bank_transfer" | "mobile_money" | "other";
  amount: string;
  externalReference: string | null;
  paymentDate: string;
  notes: string | null;
  idempotencyKey: string;
}

function validatePaymentAmount(amount: string): bigint {
  const minor = parseDecimalToScaledBigInt(amount, 2);
  if (minor <= 0n) {
    throw new Error("Conflict: payment amount must be greater than zero");
  }
  return minor;
}

function isIdenticalPayment(
  existing: typeof expensePayments.$inferSelect,
  input: CreateExpensePaymentInput,
) {
  return (
    existing.expenseId === input.expenseId &&
    existing.financialAccountId === input.financialAccountId &&
    existing.paymentSource === input.paymentSource &&
    existing.paymentMethod === input.paymentMethod &&
    parseDecimalToScaledBigInt(existing.amount, 2) ===
      parseDecimalToScaledBigInt(input.amount, 2) &&
    (existing.externalReference ?? null) === input.externalReference &&
    existing.paymentDate === input.paymentDate &&
    (existing.notes ?? null) === input.notes
  );
}

export async function createExpensePayment(
  actor: AuthenticatedContext,
  input: CreateExpensePaymentInput,
) {
  validatePaymentAmount(input.amount);

  return db.transaction(async (tx) => {
    await requireBusinessRole(
      actor,
      input.businessId,
      ["partner"],
      tx,
    );

    const [existingKey] = await tx
      .select()
      .from(expensePayments)
      .where(
        and(
          eq(expensePayments.businessId, input.businessId),
          eq(expensePayments.idempotencyKey, input.idempotencyKey),
        ),
      )
      .limit(1);

    if (existingKey) {
      if (!isIdenticalPayment(existingKey, input)) {
        throw new Error(
          "Conflict: idempotency key was reused with conflicting payment data",
        );
      }
      return { payment: existingKey, idempotent: true };
    }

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
    if (expense.status !== "approved") {
      throw new Error(
        "Conflict: only approved expenses can receive payments",
      );
    }
    if (expense.currency !== "ETB") {
      throw new Error("Conflict: only ETB expenses are supported");
    }

    if (input.paymentSource === "personal_funds") {
      if (input.financialAccountId !== null) {
        throw new Error(
          "Conflict: personal-funds payments cannot reference a financial account",
        );
      }
    } else {
      if (!input.financialAccountId) {
        throw new Error(
          "Conflict: company-account payments require a financial account",
        );
      }
      const [account] = await tx
        .select()
        .from(financialAccounts)
        .where(
          and(
            eq(financialAccounts.id, input.financialAccountId),
            eq(financialAccounts.businessId, input.businessId),
          ),
        )
        .for("update");

      if (!account) {
        throw new Error(
          "Conflict: financial account does not belong to this business",
        );
      }
      if (!account.isActive) {
        throw new Error("Conflict: financial account is inactive");
      }
      if (account.currency !== "ETB") {
        throw new Error("Conflict: financial account currency must be ETB");
      }
    }

    const completedPayments = await tx
      .select({ amount: expensePayments.amount })
      .from(expensePayments)
      .where(
        and(
          eq(expensePayments.businessId, input.businessId),
          eq(expensePayments.expenseId, input.expenseId),
          eq(expensePayments.status, "completed"),
        ),
      )
      .for("update");

    const paidMinor = sumMonetaryAmounts(
      completedPayments.map((payment) => payment.amount),
    );
    const paidMinorBigInt = parseDecimalToScaledBigInt(paidMinor, 2);
    const expenseMinor = parseDecimalToScaledBigInt(expense.amount, 2);
    const paymentMinor = parseDecimalToScaledBigInt(input.amount, 2);

    if (paidMinorBigInt + paymentMinor > expenseMinor) {
      throw new Error(
        "Conflict: payment would exceed the approved expense amount",
      );
    }

    const [payment] = await tx
      .insert(expensePayments)
      .values({
        businessId: input.businessId,
        expenseId: input.expenseId,
        financialAccountId: input.financialAccountId,
        paymentSource: input.paymentSource,
        paymentMethod: input.paymentMethod,
        amount: input.amount,
        currency: "ETB",
        paidByUserId: actor.userId,
        externalReference: input.externalReference,
        paymentDate: input.paymentDate,
        notes: input.notes,
        status: "completed",
        idempotencyKey: input.idempotencyKey,
        createdByUserId: actor.userId,
      })
      .returning();

    const newPaidMinor = paidMinorBigInt + paymentMinor;
    const derivedPaymentStatus =
      newPaidMinor === expenseMinor
        ? "fully_paid"
        : "partially_paid";

    await tx
      .update(expenses)
      .set({
        paymentStatus: derivedPaymentStatus,
        status: derivedPaymentStatus === "fully_paid" ? "posted" : "approved",
        updatedAt: new Date(),
      })
      .where(
        and(
          eq(expenses.id, input.expenseId),
          eq(expenses.businessId, input.businessId),
          eq(expenses.status, "approved"),
        ),
      );

    await writeAuditLog(
      actor,
      {
        businessId: input.businessId,
        action: "expense.payment_created",
        entityType: "expense_payment",
        entityId: payment.id,
        newValues: {
          expenseId: input.expenseId,
          amount: input.amount,
          currency: "ETB",
          paymentSource: input.paymentSource,
          paymentMethod: input.paymentMethod,
          financialAccountId: input.financialAccountId,
        },
        metadata: {
          expenseAmount: expense.amount,
          paidTotal: formatScaledBigIntToDecimal(newPaidMinor, 2),
          paymentStatus: derivedPaymentStatus,
          externalReference: input.externalReference,
        },
      },
      tx,
    );

    return { payment, idempotent: false };
  });
}

export async function listExpensePayments(
  actor: AuthenticatedContext,
  businessId: string,
  expenseId: string,
) {
  await requireBusinessPermission(
    actor,
    businessId,
    "expenses.view",
  );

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

  return db
    .select()
    .from(expensePayments)
    .where(
      and(
        eq(expensePayments.businessId, businessId),
        eq(expensePayments.expenseId, expenseId),
      ),
    )
    .orderBy(desc(expensePayments.paymentDate), desc(expensePayments.createdAt));
}

export async function listReimbursements(
  actor: AuthenticatedContext,
  businessId: string,
) {
  await requireBusinessPermission(actor, businessId, "expenses.view");

  const founders = await db
    .select({
      userId: businessMembers.userId,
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
    .orderBy(businessMembers.userId);

  if (
    founders.length !== 3 ||
    founders.some((founder) => founder.ownershipShares !== 1)
  ) {
    throw new Error(
      "Conflict: exactly three active one-share partners are required",
    );
  }

  const paidExpenses = await db
    .select({
      id: expenses.id,
      amount: expenses.amount,
      status: expenses.status,
      paymentStatus: expenses.paymentStatus,
    })
    .from(expenses)
    .where(
      and(
        eq(expenses.businessId, businessId),
        sql`${expenses.status} IN ('approved', 'posted')`,
      ),
    )
    .orderBy(desc(expenses.updatedAt));

  const summaries = [];
  for (const expense of paidExpenses) {
    const personalPayments = await db
      .select({
        paidByUserId: expensePayments.paidByUserId,
        amount: expensePayments.amount,
      })
      .from(expensePayments)
      .where(
        and(
          eq(expensePayments.businessId, businessId),
          eq(expensePayments.expenseId, expense.id),
          eq(expensePayments.paymentSource, "personal_funds"),
          eq(expensePayments.status, "completed"),
        ),
      );

    const paidMap = new Map<string, string>();
    for (const founder of founders) {
      paidMap.set(
        founder.userId,
        sumMonetaryAmounts(
          personalPayments
            .filter((payment) => payment.paidByUserId === founder.userId)
            .map((payment) => payment.amount),
        ),
      );
    }

    summaries.push({
      expenseId: expense.id,
      expenseStatus: expense.status,
      paymentStatus: expense.paymentStatus,
      ...formatReimbursementSummary(
        calculateReimbursementSummary(
          expense.amount,
          founders.map((founder) => founder.userId),
          paidMap,
        ),
      ),
    });
  }

  return summaries;
}

export async function listFinancialAccountTransactions(
  actor: AuthenticatedContext,
  businessId: string,
  accountId: string,
) {
  await requireBusinessPermission(actor, businessId, "finance.view");

  const [account] = await db
    .select({ id: financialAccounts.id })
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

  return db
    .select()
    .from(expensePayments)
    .where(
      and(
        eq(expensePayments.businessId, businessId),
        eq(expensePayments.financialAccountId, accountId),
      ),
    )
    .orderBy(desc(expensePayments.paymentDate), desc(expensePayments.createdAt));
}
