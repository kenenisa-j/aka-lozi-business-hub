import { and, desc, eq, inArray } from "drizzle-orm";
import { db } from "@/db";
import {
  expensePayments,
  expensePaymentReversals,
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
  assertReversalWithinRemaining,
  derivePaymentStatus,
  hashCanonicalRequest,
  netPaidMinor,
  normalizePaymentAmount,
} from "@/lib/finance/payment-integrity";
import {
  postExpensePaymentInTransaction,
  postExpensePaymentReversalInTransaction,
  prepareExpensePaymentReversalLinesInTransaction,
} from "@/lib/finance/expense-ledger";
import { listExpenseReimbursementBalances } from "@/lib/finance/expense-reimbursements";

type Transaction = Parameters<Parameters<typeof db.transaction>[0]>[0];

function withoutIdempotencyDetails<
  T extends {
    requestHash: string | null;
    idempotencyKey: string | null;
  },
>(
  record: T,
) {
  const {
    requestHash: _requestHash,
    idempotencyKey: _idempotencyKey,
    ...publicRecord
  } = record;
  return publicRecord;
}

function assertLegacyReversalConsistency(
  payments: readonly {
    id: string;
    amount: string;
    status: "completed" | "reversed";
  }[],
  reversals: readonly {
    paymentId: string;
    amount: string;
  }[],
) {
  for (const payment of payments) {
    if (payment.status !== "reversed") {
      continue;
    }
    const reversedMinor = reversals
      .filter((reversal) => reversal.paymentId === payment.id)
      .reduce(
        (total, reversal) =>
          total + parseDecimalToScaledBigInt(reversal.amount, 2),
        0n,
      );
    if (reversedMinor !== parseDecimalToScaledBigInt(payment.amount, 2)) {
      throw new Error(
        "Conflict: legacy reversed payment history is incomplete and requires reconciliation",
      );
    }
  }
}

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

function isIdenticalPayment(
  existing: typeof expensePayments.$inferSelect,
  input: CreateExpensePaymentInput,
  actorUserId: string,
  requestHash: string,
) {
  if (
    existing.createdByUserId !== actorUserId ||
    existing.paidByUserId !== actorUserId
  ) {
    return false;
  }
  if (existing.requestHash !== null) {
    return existing.requestHash === requestHash;
  }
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

function canonicalPaymentRequest(
  actor: AuthenticatedContext,
  input: CreateExpensePaymentInput,
) {
  const amount = normalizePaymentAmount(input.amount);
  const idempotencyKey = input.idempotencyKey.trim();
  if (!idempotencyKey || idempotencyKey.length > 200) {
    throw new Error(
      "Conflict: idempotency key must be 1 to 200 characters",
    );
  }
  const canonicalInput = {
    ...input,
    amount,
    idempotencyKey,
    externalReference: input.externalReference?.trim() || null,
    notes: input.notes?.trim() || null,
  };
  const requestHash = hashCanonicalRequest({
    operation: "expense_payment.create",
    businessId: canonicalInput.businessId,
    actorUserId: actor.userId,
    expenseId: canonicalInput.expenseId,
    financialAccountId: canonicalInput.financialAccountId,
    paymentSource: canonicalInput.paymentSource,
    paymentMethod: canonicalInput.paymentMethod,
    amount: canonicalInput.amount,
    externalReference: canonicalInput.externalReference,
    paymentDate: canonicalInput.paymentDate,
    notes: canonicalInput.notes,
    idempotencyKey: canonicalInput.idempotencyKey,
  });
  return {
    canonicalInput,
    requestHash,
    paymentMinor: parseDecimalToScaledBigInt(amount, 2),
  };
}

async function findExistingPayment(
  executor: Transaction,
  input: CreateExpensePaymentInput,
  actor: AuthenticatedContext,
  requestHash: string,
) {
  const [existing] = await executor
    .select()
    .from(expensePayments)
    .where(
      and(
        eq(expensePayments.businessId, input.businessId),
        eq(expensePayments.idempotencyKey, input.idempotencyKey),
      ),
    )
    .limit(1);
  if (!existing) {
    return null;
  }
  if (!isIdenticalPayment(existing, input, actor.userId, requestHash)) {
    throw new Error(
      "Conflict: idempotency key was reused by another actor or with conflicting payment data",
    );
  }
  return {
    payment: withoutIdempotencyDetails(existing),
    idempotent: true,
  };
}

async function loadNetPaidMinor(
  executor: Transaction,
  businessId: string,
  expenseId: string,
) {
  const payments = await executor
    .select({
      id: expensePayments.id,
      amount: expensePayments.amount,
      status: expensePayments.status,
    })
    .from(expensePayments)
    .where(
      and(
        eq(expensePayments.businessId, businessId),
        eq(expensePayments.expenseId, expenseId),
      ),
    );
  if (payments.length === 0) {
    return 0n;
  }
  const reversals = await executor
    .select({
      paymentId: expensePaymentReversals.paymentId,
      amount: expensePaymentReversals.amount,
    })
    .from(expensePaymentReversals)
    .where(
      and(
        eq(expensePaymentReversals.businessId, businessId),
        inArray(
          expensePaymentReversals.paymentId,
          payments.map((payment) => payment.id),
        ),
      ),
    );
  assertLegacyReversalConsistency(payments, reversals);
  return netPaidMinor(payments, reversals);
}

export async function createExpensePayment(
  actor: AuthenticatedContext,
  input: CreateExpensePaymentInput,
) {
  const {
    canonicalInput,
    requestHash,
    paymentMinor,
  } = canonicalPaymentRequest(actor, input);

  return db.transaction(async (tx) => {
    await requireBusinessRole(
      actor,
      canonicalInput.businessId,
      ["partner"],
      tx,
    );

    const alreadyCreated = await findExistingPayment(
      tx,
      canonicalInput,
      actor,
      requestHash,
    );
    if (alreadyCreated) {
      return alreadyCreated;
    }

    const [expense] = await tx
      .select()
      .from(expenses)
      .where(
        and(
          eq(expenses.id, canonicalInput.expenseId),
          eq(expenses.businessId, canonicalInput.businessId),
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

    const afterExpenseLock = await findExistingPayment(
      tx,
      canonicalInput,
      actor,
      requestHash,
    );
    if (afterExpenseLock) {
      return afterExpenseLock;
    }

    if (canonicalInput.paymentSource === "personal_funds") {
      if (canonicalInput.financialAccountId !== null) {
        throw new Error(
          "Conflict: personal-funds payments cannot reference a financial account",
        );
      }
    } else {
      if (!canonicalInput.financialAccountId) {
        throw new Error(
          "Conflict: company-account payments require a financial account",
        );
      }
      const [account] = await tx
        .select()
        .from(financialAccounts)
        .where(
          and(
            eq(financialAccounts.id, canonicalInput.financialAccountId),
            eq(financialAccounts.businessId, canonicalInput.businessId),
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

    const paidMinor = await loadNetPaidMinor(
      tx,
      canonicalInput.businessId,
      canonicalInput.expenseId,
    );
    const expenseMinor = parseDecimalToScaledBigInt(expense.amount, 2);

    if (paidMinor + paymentMinor > expenseMinor) {
      throw new Error(
        "Conflict: payment would exceed the approved expense amount",
      );
    }

    const [payment] = await tx
      .insert(expensePayments)
      .values({
        businessId: canonicalInput.businessId,
        expenseId: canonicalInput.expenseId,
        financialAccountId: canonicalInput.financialAccountId,
        paymentSource: canonicalInput.paymentSource,
        paymentMethod: canonicalInput.paymentMethod,
        amount: canonicalInput.amount,
        currency: "ETB",
        paidByUserId: actor.userId,
        externalReference: canonicalInput.externalReference,
        paymentDate: canonicalInput.paymentDate,
        notes: canonicalInput.notes,
        status: "completed",
        idempotencyKey: canonicalInput.idempotencyKey,
        requestHash,
        createdByUserId: actor.userId,
      })
      .onConflictDoNothing({
        target: [expensePayments.businessId, expensePayments.idempotencyKey],
      })
      .returning();

    if (!payment) {
      const concurrentResult = await findExistingPayment(
        tx,
        canonicalInput,
        actor,
        requestHash,
      );
      if (concurrentResult) {
        return concurrentResult;
      }
      throw new Error("Conflict: payment idempotency key could not be claimed");
    }

    await postExpensePaymentInTransaction(tx, actor, expense, payment);

    const newPaidMinor = paidMinor + paymentMinor;
    const derivedPaymentStatus = derivePaymentStatus(newPaidMinor, expenseMinor);

    await writeAuditLog(
      actor,
      {
        businessId: canonicalInput.businessId,
        action: "expense.payment_created",
        entityType: "expense_payment",
        entityId: payment.id,
        newValues: {
          expenseId: canonicalInput.expenseId,
          amount: canonicalInput.amount,
          currency: "ETB",
          paymentSource: canonicalInput.paymentSource,
          paymentMethod: canonicalInput.paymentMethod,
          financialAccountId: canonicalInput.financialAccountId,
        },
        metadata: {
          expenseAmount: expense.amount,
          paidTotal: formatScaledBigIntToDecimal(newPaidMinor, 2),
          paymentStatus: derivedPaymentStatus,
          externalReference: canonicalInput.externalReference,
          requestHash,
        },
      },
      tx,
    );

    return {
      payment: withoutIdempotencyDetails(payment),
      idempotent: false,
    };
  });
}

export interface ReverseExpensePaymentInput {
  businessId: string;
  expenseId: string;
  paymentId: string;
  amount: string;
  reason: string;
  idempotencyKey: string;
}

function canonicalReversalRequest(
  actor: AuthenticatedContext,
  input: ReverseExpensePaymentInput,
) {
  const amount = normalizePaymentAmount(input.amount);
  const idempotencyKey = input.idempotencyKey.trim();
  if (!idempotencyKey || idempotencyKey.length > 200) {
    throw new Error(
      "Conflict: idempotency key must be 1 to 200 characters",
    );
  }
  const reason = input.reason.trim();
  if (!reason) {
    throw new Error("Conflict: a reversal reason is required");
  }
  const canonicalInput = { ...input, amount, reason, idempotencyKey };
  const requestHash = hashCanonicalRequest({
    operation: "expense_payment.reverse",
    businessId: canonicalInput.businessId,
    actorUserId: actor.userId,
    expenseId: canonicalInput.expenseId,
    paymentId: canonicalInput.paymentId,
    amount: canonicalInput.amount,
    reason: canonicalInput.reason,
    idempotencyKey: canonicalInput.idempotencyKey,
  });
  return { canonicalInput, requestHash };
}

function isIdenticalReversal(
  existing: typeof expensePaymentReversals.$inferSelect,
  input: ReverseExpensePaymentInput,
  actorUserId: string,
  requestHash: string,
) {
  return (
    existing.reversedByUserId === actorUserId &&
    existing.requestHash === requestHash &&
    existing.paymentId === input.paymentId &&
    existing.expenseId === input.expenseId &&
    parseDecimalToScaledBigInt(existing.amount, 2) ===
      parseDecimalToScaledBigInt(input.amount, 2) &&
    existing.reason === input.reason
  );
}

async function findExistingReversal(
  executor: Transaction,
  input: ReverseExpensePaymentInput,
  actor: AuthenticatedContext,
  requestHash: string,
) {
  const [existing] = await executor
    .select()
    .from(expensePaymentReversals)
    .where(
      and(
        eq(expensePaymentReversals.businessId, input.businessId),
        eq(expensePaymentReversals.idempotencyKey, input.idempotencyKey),
      ),
    )
    .limit(1);
  if (!existing) {
    return null;
  }
  if (!isIdenticalReversal(existing, input, actor.userId, requestHash)) {
    throw new Error(
      "Conflict: idempotency key was reused by another actor or with conflicting reversal data",
    );
  }
  return {
    reversal: withoutIdempotencyDetails(existing),
    idempotent: true,
  };
}

export async function reverseExpensePayment(
  actor: AuthenticatedContext,
  input: ReverseExpensePaymentInput,
) {
  const { canonicalInput, requestHash } = canonicalReversalRequest(actor, input);

  return db.transaction(async (tx) => {
    await requireBusinessRole(actor, canonicalInput.businessId, ["partner"], tx);

    const existing = await findExistingReversal(
      tx,
      canonicalInput,
      actor,
      requestHash,
    );
    if (existing) {
      return existing;
    }

    const [expense] = await tx
      .select()
      .from(expenses)
      .where(
        and(
          eq(expenses.id, canonicalInput.expenseId),
          eq(expenses.businessId, canonicalInput.businessId),
        ),
      )
      .for("update");
    if (!expense) {
      throw new Error("Not found: expense not found");
    }
    if (!["approved", "posted", "voided"].includes(expense.status)) {
      throw new Error(
        "Conflict: payment reversals require an approved or historical expense",
      );
    }

    const afterExpenseLock = await findExistingReversal(
      tx,
      canonicalInput,
      actor,
      requestHash,
    );
    if (afterExpenseLock) {
      return afterExpenseLock;
    }

    const [payment] = await tx
      .select()
      .from(expensePayments)
      .where(
        and(
          eq(expensePayments.id, canonicalInput.paymentId),
          eq(expensePayments.businessId, canonicalInput.businessId),
          eq(expensePayments.expenseId, canonicalInput.expenseId),
        ),
      )
      .for("update");
    if (!payment) {
      throw new Error("Not found: payment not found");
    }

    const priorReversals = await tx
      .select({
        paymentId: expensePaymentReversals.paymentId,
        amount: expensePaymentReversals.amount,
      })
      .from(expensePaymentReversals)
      .where(
        and(
          eq(expensePaymentReversals.businessId, canonicalInput.businessId),
          eq(expensePaymentReversals.paymentId, payment.id),
        ),
      );
    assertLegacyReversalConsistency([payment], priorReversals);
    const alreadyReversed = sumMonetaryAmounts(
      priorReversals.map((reversal) => reversal.amount),
    );
    assertReversalWithinRemaining(
      payment.amount,
      alreadyReversed,
      canonicalInput.amount,
    );

    await prepareExpensePaymentReversalLinesInTransaction(
      tx,
      payment,
      alreadyReversed,
      canonicalInput.amount,
    );

    const [reversal] = await tx
      .insert(expensePaymentReversals)
      .values({
        businessId: canonicalInput.businessId,
        paymentId: canonicalInput.paymentId,
        expenseId: canonicalInput.expenseId,
        amount: canonicalInput.amount,
        reason: canonicalInput.reason,
        idempotencyKey: canonicalInput.idempotencyKey,
        requestHash,
        reversedByUserId: actor.userId,
      })
      .onConflictDoNothing({
        target: [
          expensePaymentReversals.businessId,
          expensePaymentReversals.idempotencyKey,
        ],
      })
      .returning();

    if (!reversal) {
      const concurrentResult = await findExistingReversal(
        tx,
        canonicalInput,
        actor,
        requestHash,
      );
      if (concurrentResult) {
        return concurrentResult;
      }
      throw new Error("Conflict: reversal idempotency key could not be claimed");
    }

    await postExpensePaymentReversalInTransaction(
      tx,
      actor,
      payment,
      reversal,
      alreadyReversed,
    );

    const expenseNetPaidMinor = await loadNetPaidMinor(
      tx,
      canonicalInput.businessId,
      canonicalInput.expenseId,
    );
    const expenseMinor = parseDecimalToScaledBigInt(expense.amount, 2);
    const paymentReversedMinor =
      parseDecimalToScaledBigInt(alreadyReversed, 2) +
      parseDecimalToScaledBigInt(canonicalInput.amount, 2);

    await writeAuditLog(
      actor,
      {
        businessId: canonicalInput.businessId,
        action: "expense.payment_reversed",
        entityType: "expense_payment_reversal",
        entityId: reversal.id,
        newValues: {
          paymentId: payment.id,
          expenseId: canonicalInput.expenseId,
          amount: canonicalInput.amount,
          reason: canonicalInput.reason,
          reversedByUserId: actor.userId,
        },
        metadata: {
          originalPaymentAmount: payment.amount,
          cumulativeReversedAmount: formatScaledBigIntToDecimal(
            paymentReversedMinor,
            2,
          ),
          remainingReversibleAmount: formatScaledBigIntToDecimal(
            parseDecimalToScaledBigInt(payment.amount, 2) -
              paymentReversedMinor,
            2,
          ),
          expenseNetPaidAmount: formatScaledBigIntToDecimal(
            expenseNetPaidMinor,
            2,
          ),
          paymentStatus: derivePaymentStatus(
            expenseNetPaidMinor,
            expenseMinor,
          ),
          requestHash,
        },
      },
      tx,
    );

    return {
      reversal: withoutIdempotencyDetails(reversal),
      idempotent: false,
      expenseNetPaidAmount: formatScaledBigIntToDecimal(
        expenseNetPaidMinor,
        2,
      ),
      paymentStatus: derivePaymentStatus(expenseNetPaidMinor, expenseMinor),
    };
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

  const payments = await db
    .select()
    .from(expensePayments)
    .where(
      and(
        eq(expensePayments.businessId, businessId),
        eq(expensePayments.expenseId, expenseId),
      ),
    )
    .orderBy(desc(expensePayments.paymentDate), desc(expensePayments.createdAt));
  if (payments.length === 0) {
    return [];
  }
  const reversals = await db
    .select()
    .from(expensePaymentReversals)
    .where(
      and(
        eq(expensePaymentReversals.businessId, businessId),
        inArray(
          expensePaymentReversals.paymentId,
          payments.map((payment) => payment.id),
        ),
      ),
    )
    .orderBy(desc(expensePaymentReversals.reversedAt));
  assertLegacyReversalConsistency(payments, reversals);
  return payments.map((payment) => {
    const paymentReversals = reversals.filter(
      (reversal) => reversal.paymentId === payment.id,
    );
    const reversedMinor = paymentReversals.reduce(
      (total, reversal) =>
        total + parseDecimalToScaledBigInt(reversal.amount, 2),
      0n,
    );
    const amountMinor = parseDecimalToScaledBigInt(payment.amount, 2);
    const remainingMinor = amountMinor - reversedMinor;
    if (remainingMinor < 0n) {
      throw new Error(
        "Conflict: payment reversals exceed the original payment amount",
      );
    }
    return {
      ...withoutIdempotencyDetails(payment),
      status: remainingMinor === 0n ? "reversed" : "completed",
      reversedAmount: formatScaledBigIntToDecimal(reversedMinor, 2),
      netAmount: formatScaledBigIntToDecimal(remainingMinor, 2),
      reversalStatus:
        reversedMinor === 0n
          ? "not_reversed"
          : remainingMinor === 0n
            ? "fully_reversed"
            : "partially_reversed",
      reversals: paymentReversals.map(withoutIdempotencyDetails),
    };
  });
}

export async function listExpensePaymentReversals(
  actor: AuthenticatedContext,
  businessId: string,
  expenseId: string,
  paymentId: string,
) {
  await requireBusinessPermission(actor, businessId, "expenses.view");
  const [payment] = await db
    .select({ id: expensePayments.id })
    .from(expensePayments)
    .where(
      and(
        eq(expensePayments.id, paymentId),
        eq(expensePayments.businessId, businessId),
        eq(expensePayments.expenseId, expenseId),
      ),
    )
    .limit(1);
  if (!payment) {
    throw new Error("Not found: payment not found");
  }
  const reversals = await db
    .select()
    .from(expensePaymentReversals)
    .where(
      and(
        eq(expensePaymentReversals.businessId, businessId),
        eq(expensePaymentReversals.paymentId, paymentId),
      ),
    )
    .orderBy(desc(expensePaymentReversals.reversedAt));
  return reversals.map(withoutIdempotencyDetails);
}

export async function listReimbursements(
  actor: AuthenticatedContext,
  businessId: string,
) {
  return listExpenseReimbursementBalances(actor, businessId);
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

  const payments = await db
    .select()
    .from(expensePayments)
    .where(
      and(
        eq(expensePayments.businessId, businessId),
        eq(expensePayments.financialAccountId, accountId),
      ),
    )
    .orderBy(desc(expensePayments.paymentDate), desc(expensePayments.createdAt));
  if (payments.length === 0) {
    return [];
  }
  const reversals = await db
    .select()
    .from(expensePaymentReversals)
    .where(
      and(
        eq(expensePaymentReversals.businessId, businessId),
        inArray(
          expensePaymentReversals.paymentId,
          payments.map((payment) => payment.id),
        ),
      ),
    );
  assertLegacyReversalConsistency(payments, reversals);
  return payments.map((payment) => {
    const paymentReversals = reversals.filter(
      (reversal) => reversal.paymentId === payment.id,
    );
    const reversedMinor = paymentReversals.reduce(
      (total, reversal) =>
        total + parseDecimalToScaledBigInt(reversal.amount, 2),
      0n,
    );
    const remainingMinor =
      parseDecimalToScaledBigInt(payment.amount, 2) - reversedMinor;
    if (remainingMinor < 0n) {
      throw new Error(
        "Conflict: payment reversals exceed the original payment amount",
      );
    }
    return {
      ...withoutIdempotencyDetails(payment),
      status: remainingMinor === 0n ? "reversed" : "completed",
      reversedAmount: formatScaledBigIntToDecimal(reversedMinor, 2),
      netAmount: formatScaledBigIntToDecimal(remainingMinor, 2),
      reversals: paymentReversals.map(withoutIdempotencyDetails),
    };
  });
}
