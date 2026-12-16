import { and, eq, inArray, sql } from "drizzle-orm";
import { db } from "@/db";
import {
  businesses,
  chartOfAccounts,
  expenseAllocations,
  expensePayments,
  expensePaymentReversals,
  expenses,
  financialAccounts,
  founderReimbursementPaymentReversals,
  founderReimbursementPayments,
  journalEntries,
  journalEntryLines,
} from "@/db/schema";
import {
  requireBusinessPermission,
  requireBusinessRole,
  writeAuditLog,
  type AuthenticatedContext,
} from "@/lib/auth/authorization";
import { hashCanonicalRequest } from "@/lib/finance/payment-integrity";
import {
  formatScaledBigIntToDecimal,
  parseDecimalToScaledBigInt,
} from "@/lib/finance/money";
import {
  postJournalEntryInTransaction,
} from "@/lib/finance/ledger";
import {
  getFounderExpenseAccountBalance,
} from "@/lib/finance/expense-ledger";
import { reverseJournalLinesByAmount } from "@/lib/finance/ledger-rules";

type Transaction = Parameters<Parameters<typeof db.transaction>[0]>[0];

export interface CreateReimbursementPaymentInput {
  businessId: string;
  expenseId: string;
  founderUserId: string;
  financialAccountId: string;
  paymentMethod: "cash" | "bank_transfer" | "mobile_money" | "other";
  amount: string;
  paymentDate: string;
  externalReference: string | null;
  notes: string | null;
  idempotencyKey: string;
}

export interface ReverseReimbursementPaymentInput {
  businessId: string;
  reimbursementPaymentId: string;
  amount: string;
  reason: string;
  idempotencyKey: string;
}

function withoutIdempotencyDetails<
  T extends { requestHash: string; idempotencyKey: string },
>(record: T) {
  const {
    requestHash: _requestHash,
    idempotencyKey: _idempotencyKey,
    ...publicRecord
  } = record;
  return publicRecord;
}

function normalizeAmount(value: string) {
  const amount = formatScaledBigIntToDecimal(
    parseDecimalToScaledBigInt(value, 2),
    2,
  );
  if (parseDecimalToScaledBigInt(amount, 2) <= 0n) {
    throw new Error("Conflict: reimbursement amount must be positive");
  }
  return amount;
}

function normalizeKey(value: string) {
  const key = value.trim();
  if (!key || key.length > 200) {
    throw new Error("Conflict: idempotency key must be 1 to 200 characters");
  }
  return key;
}

async function lockBusinessAndAuthorize(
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

function samePayment(
  existing: typeof founderReimbursementPayments.$inferSelect,
  actor: AuthenticatedContext,
  input: CreateReimbursementPaymentInput,
  requestHash: string,
) {
  return (
    existing.paidByUserId === actor.userId &&
    existing.requestHash === requestHash &&
    existing.expenseId === input.expenseId &&
    existing.founderUserId === input.founderUserId &&
    existing.financialAccountId === input.financialAccountId &&
    existing.paymentMethod === input.paymentMethod &&
    existing.amount === input.amount &&
    existing.paymentDate === input.paymentDate &&
    (existing.externalReference ?? null) === input.externalReference &&
    (existing.notes ?? null) === input.notes
  );
}

async function findExistingPayment(
  tx: Transaction,
  actor: AuthenticatedContext,
  input: CreateReimbursementPaymentInput,
  requestHash: string,
) {
  const [existing] = await tx
    .select()
    .from(founderReimbursementPayments)
    .where(
      and(
        eq(founderReimbursementPayments.businessId, input.businessId),
        eq(founderReimbursementPayments.idempotencyKey, input.idempotencyKey),
      ),
    )
    .limit(1);
  if (!existing) {
    return null;
  }
  if (!samePayment(existing, actor, input, requestHash)) {
    throw new Error(
      "Conflict: reimbursement idempotency key was reused by another actor or with different data",
    );
  }
  return { payment: withoutIdempotencyDetails(existing), idempotent: true };
}

export async function createFounderReimbursementPayment(
  actor: AuthenticatedContext,
  rawInput: CreateReimbursementPaymentInput,
) {
  const input = {
    ...rawInput,
    amount: normalizeAmount(rawInput.amount),
    idempotencyKey: normalizeKey(rawInput.idempotencyKey),
    externalReference: rawInput.externalReference?.trim() || null,
    notes: rawInput.notes?.trim() || null,
  };
  const requestHash = hashCanonicalRequest({
    operation: "founder_reimbursement.pay",
    businessId: input.businessId,
    actorUserId: actor.userId,
    expenseId: input.expenseId,
    founderUserId: input.founderUserId,
    financialAccountId: input.financialAccountId,
    paymentMethod: input.paymentMethod,
    amount: input.amount,
    paymentDate: input.paymentDate,
    externalReference: input.externalReference,
    notes: input.notes,
    idempotencyKey: input.idempotencyKey,
  });

  return db.transaction(async (tx) => {
    await lockBusinessAndAuthorize(tx, actor, input.businessId);
    const existing = await findExistingPayment(tx, actor, input, requestHash);
    if (existing) {
      return existing;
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
    if (!expense || expense.status !== "approved") {
      throw new Error("Conflict: reimbursement requires an approved expense");
    }
    if (expense.fundingTreatment !== "personal_funds") {
      throw new Error(
        "Conflict: only personal-funds expenses create reimbursement payables",
      );
    }

    const [allocation] = await tx
      .select({ founderUserId: expenseAllocations.founderUserId })
      .from(expenseAllocations)
      .where(
        and(
          eq(expenseAllocations.businessId, input.businessId),
          eq(expenseAllocations.expenseId, input.expenseId),
          eq(
            expenseAllocations.expenseRevisionNumber,
            expense.revisionNumber,
          ),
          eq(expenseAllocations.founderUserId, input.founderUserId),
        ),
      )
      .limit(1);
    if (!allocation) {
      throw new Error(
        "Conflict: reimbursement founder is not in the approved allocation snapshot",
      );
    }

    const [financialAccount] = await tx
      .select()
      .from(financialAccounts)
      .where(
        and(
          eq(financialAccounts.id, input.financialAccountId),
          eq(financialAccounts.businessId, input.businessId),
        ),
      )
      .for("update");
    if (
      !financialAccount ||
      !financialAccount.isActive ||
      financialAccount.currency !== "ETB" ||
      !financialAccount.ledgerAccountId
    ) {
      throw new Error(
        "Conflict: reimbursement source must be an active, mapped ETB financial account",
      );
    }
    const [bankAccount] = await tx
      .select()
      .from(chartOfAccounts)
      .where(
        and(
          eq(chartOfAccounts.id, financialAccount.ledgerAccountId),
          eq(chartOfAccounts.businessId, input.businessId),
        ),
      )
      .for("update");
    if (!bankAccount || !bankAccount.isActive || bankAccount.accountType !== "asset") {
      throw new Error("Conflict: reimbursement source must map to an active asset account");
    }

    const payable = await getFounderExpenseAccountBalance(
      tx,
      input.businessId,
      input.expenseId,
      input.founderUserId,
      "founder_reimbursement_payable",
    );
    if (parseDecimalToScaledBigInt(input.amount, 2) > payable.balanceMinor) {
      throw new Error(
        "Conflict: reimbursement exceeds this founder's outstanding payable",
      );
    }

    const [payment] = await tx
      .insert(founderReimbursementPayments)
      .values({
        businessId: input.businessId,
        expenseId: input.expenseId,
        founderUserId: input.founderUserId,
        financialAccountId: input.financialAccountId,
        paymentMethod: input.paymentMethod,
        amount: input.amount,
        paymentDate: input.paymentDate,
        externalReference: input.externalReference,
        notes: input.notes,
        idempotencyKey: input.idempotencyKey,
        requestHash,
        paidByUserId: actor.userId,
      })
      .onConflictDoNothing({
        target: [
          founderReimbursementPayments.businessId,
          founderReimbursementPayments.idempotencyKey,
        ],
      })
      .returning();
    if (!payment) {
      const concurrent = await findExistingPayment(
        tx,
        actor,
        input,
        requestHash,
      );
      if (concurrent) {
        return concurrent;
      }
      throw new Error(
        "Conflict: reimbursement idempotency key could not be claimed",
      );
    }

    const journal = await postJournalEntryInTransaction(tx, actor, {
      businessId: input.businessId,
      entryDate: input.paymentDate,
      description: `Founder reimbursement ${payment.id}`,
      idempotencyKey: `founder-reimbursement:${payment.id}`,
      sourceEvent: {
        type: "founder_reimbursement_payment",
        id: payment.id,
      },
      lines: [
        {
          accountId: payable.account.id,
          description: "Founder reimbursement settlement",
          debitAmount: input.amount,
          creditAmount: "0.00",
          founderUserId: input.founderUserId,
          sourceExpenseId: input.expenseId,
        },
        {
          accountId: bankAccount.id,
          description: financialAccount.name,
          debitAmount: "0.00",
          creditAmount: input.amount,
          financialAccountId: financialAccount.id,
          sourceExpenseId: input.expenseId,
        },
      ],
    });

    await writeAuditLog(
      actor,
      {
        businessId: input.businessId,
        action: "expense.reimbursement_paid",
        entityType: "founder_reimbursement_payment",
        entityId: payment.id,
        newValues: {
          expenseId: input.expenseId,
          founderUserId: input.founderUserId,
          amount: input.amount,
          financialAccountId: input.financialAccountId,
          journalEntryId: journal.entry.id,
        },
        metadata: { requestHash },
      },
      tx,
    );

    return {
      payment: withoutIdempotencyDetails(payment),
      journalEntryId: journal.entry.id,
      idempotent: false,
    };
  });
}

function sameReversal(
  existing: typeof founderReimbursementPaymentReversals.$inferSelect,
  actor: AuthenticatedContext,
  input: ReverseReimbursementPaymentInput,
  requestHash: string,
) {
  return (
    existing.reversedByUserId === actor.userId &&
    existing.requestHash === requestHash &&
    existing.reimbursementPaymentId === input.reimbursementPaymentId &&
    existing.amount === input.amount &&
    existing.reason === input.reason
  );
}

export async function reverseFounderReimbursementPayment(
  actor: AuthenticatedContext,
  rawInput: ReverseReimbursementPaymentInput,
) {
  const input = {
    ...rawInput,
    amount: normalizeAmount(rawInput.amount),
    reason: rawInput.reason.trim(),
    idempotencyKey: normalizeKey(rawInput.idempotencyKey),
  };
  if (!input.reason || input.reason.length > 4000) {
    throw new Error("Conflict: reversal reason must be 1 to 4000 characters");
  }
  const requestHash = hashCanonicalRequest({
    operation: "founder_reimbursement.reverse",
    businessId: input.businessId,
    actorUserId: actor.userId,
    reimbursementPaymentId: input.reimbursementPaymentId,
    amount: input.amount,
    reason: input.reason,
    idempotencyKey: input.idempotencyKey,
  });

  return db.transaction(async (tx) => {
    await lockBusinessAndAuthorize(tx, actor, input.businessId);
    const [existing] = await tx
      .select()
      .from(founderReimbursementPaymentReversals)
      .where(
        and(
          eq(
            founderReimbursementPaymentReversals.businessId,
            input.businessId,
          ),
          eq(
            founderReimbursementPaymentReversals.idempotencyKey,
            input.idempotencyKey,
          ),
        ),
      )
      .limit(1);
    if (existing) {
      if (!sameReversal(existing, actor, input, requestHash)) {
        throw new Error(
          "Conflict: reimbursement reversal key was reused by another actor or with different data",
        );
      }
      return {
        reversal: withoutIdempotencyDetails(existing),
        idempotent: true,
      };
    }

    const [payment] = await tx
      .select()
      .from(founderReimbursementPayments)
      .where(
        and(
          eq(
            founderReimbursementPayments.id,
            input.reimbursementPaymentId,
          ),
          eq(founderReimbursementPayments.businessId, input.businessId),
        ),
      )
      .for("update");
    if (!payment) {
      throw new Error("Not found: reimbursement payment not found");
    }
    const priorReversals = await tx
      .select({ amount: founderReimbursementPaymentReversals.amount })
      .from(founderReimbursementPaymentReversals)
      .where(
        and(
          eq(
            founderReimbursementPaymentReversals.businessId,
            input.businessId,
          ),
          eq(
            founderReimbursementPaymentReversals.reimbursementPaymentId,
            payment.id,
          ),
        ),
      );
    const alreadyReversed = priorReversals.reduce(
      (total, row) => total + parseDecimalToScaledBigInt(row.amount, 2),
      0n,
    );
    const requested = parseDecimalToScaledBigInt(input.amount, 2);
    if (
      alreadyReversed + requested >
      parseDecimalToScaledBigInt(payment.amount, 2)
    ) {
      throw new Error(
        "Conflict: reimbursement reversal exceeds the unreversed payment amount",
      );
    }

    const [reversal] = await tx
      .insert(founderReimbursementPaymentReversals)
      .values({
        businessId: input.businessId,
        reimbursementPaymentId: payment.id,
        expenseId: payment.expenseId,
        founderUserId: payment.founderUserId,
        amount: input.amount,
        reason: input.reason,
        idempotencyKey: input.idempotencyKey,
        requestHash,
        reversedByUserId: actor.userId,
      })
      .onConflictDoNothing({
        target: [
          founderReimbursementPaymentReversals.businessId,
          founderReimbursementPaymentReversals.idempotencyKey,
        ],
      })
      .returning();
    if (!reversal) {
      const [concurrent] = await tx
        .select()
        .from(founderReimbursementPaymentReversals)
        .where(
          and(
            eq(
              founderReimbursementPaymentReversals.businessId,
              input.businessId,
            ),
            eq(
              founderReimbursementPaymentReversals.idempotencyKey,
              input.idempotencyKey,
            ),
          ),
        )
        .limit(1);
      if (concurrent && sameReversal(concurrent, actor, input, requestHash)) {
        return {
          reversal: withoutIdempotencyDetails(concurrent),
          idempotent: true,
        };
      }
      throw new Error(
        "Conflict: reimbursement reversal key was reused or could not be claimed",
      );
    }

    const [original] = await tx
      .select()
      .from(journalEntries)
      .where(
        and(
          eq(journalEntries.businessId, input.businessId),
          eq(journalEntries.sourceType, "founder_reimbursement_payment"),
          eq(journalEntries.sourceId, payment.id),
          eq(journalEntries.status, "posted"),
        ),
      )
      .limit(1);
    if (!original) {
      throw new Error(
        "Conflict: historical reimbursement has no ledger entry; reconcile it explicitly before reversal",
      );
    }
    const originalLines = await tx
      .select()
      .from(journalEntryLines)
      .where(eq(journalEntryLines.journalEntryId, original.id))
      .orderBy(journalEntryLines.lineNumber);
    const alreadyReversedAmount = formatScaledBigIntToDecimal(
      alreadyReversed,
      2,
    );
    const compensatingLines = reverseJournalLinesByAmount(
      originalLines.map((line) => ({
        accountId: line.accountId,
        description: line.description,
        debitAmount: line.debitAmount,
        creditAmount: line.creditAmount,
        founderUserId: line.founderUserId,
        financialAccountId: line.financialAccountId,
        expenseCategoryId: line.expenseCategoryId,
        sourceExpenseId: line.sourceExpenseId,
      })),
      alreadyReversedAmount,
      input.amount,
    );
    const journal = await postJournalEntryInTransaction(tx, actor, {
      businessId: input.businessId,
      entryDate: new Intl.DateTimeFormat("en-CA", {
        timeZone: "Africa/Addis_Ababa",
      }).format(new Date()),
      description: `Reversal of founder reimbursement ${payment.id}: ${input.reason}`,
      idempotencyKey: `founder-reimbursement-reversal:${reversal.id}`,
      sourceEvent: {
        type: "founder_reimbursement_reversal",
        id: reversal.id,
      },
      lines: compensatingLines,
    });

    await writeAuditLog(
      actor,
      {
        businessId: input.businessId,
        action: "expense.reimbursement_reversed",
        entityType: "founder_reimbursement_payment_reversal",
        entityId: reversal.id,
        newValues: {
          reimbursementPaymentId: payment.id,
          expenseId: payment.expenseId,
          founderUserId: payment.founderUserId,
          amount: input.amount,
          reason: input.reason,
          journalEntryId: journal.entry.id,
        },
        metadata: { requestHash },
      },
      tx,
    );

    return {
      reversal: withoutIdempotencyDetails(reversal),
      journalEntryId: journal.entry.id,
      idempotent: false,
    };
  });
}

export async function listExpenseReimbursementPayments(
  actor: AuthenticatedContext,
  businessId: string,
  expenseId?: string,
) {
  await requireBusinessPermission(actor, businessId, "expenses.view");
  const predicates = [
    eq(founderReimbursementPayments.businessId, businessId),
  ];
  if (expenseId) {
    predicates.push(eq(founderReimbursementPayments.expenseId, expenseId));
  }
  const payments = await db
    .select()
    .from(founderReimbursementPayments)
    .where(and(...predicates))
    .orderBy(founderReimbursementPayments.createdAt);
  if (payments.length === 0) {
    return [];
  }
  const reversals = await db
    .select()
    .from(founderReimbursementPaymentReversals)
    .where(
      and(
        eq(founderReimbursementPaymentReversals.businessId, businessId),
        inArray(
          founderReimbursementPaymentReversals.reimbursementPaymentId,
          payments.map((payment) => payment.id),
        ),
      ),
    );
  return payments.map((payment) => {
    const paymentReversals = reversals.filter(
      (reversal) => reversal.reimbursementPaymentId === payment.id,
    );
    const reversed = paymentReversals.reduce(
      (total, reversal) =>
        total + parseDecimalToScaledBigInt(reversal.amount, 2),
      0n,
    );
    return {
      ...withoutIdempotencyDetails(payment),
      reversedAmount: formatScaledBigIntToDecimal(reversed, 2),
      remainingAmount: formatScaledBigIntToDecimal(
        parseDecimalToScaledBigInt(payment.amount, 2) - reversed,
        2,
      ),
      reversals: paymentReversals.map(withoutIdempotencyDetails),
    };
  });
}

export async function listExpenseReimbursementBalances(
  actor: AuthenticatedContext,
  businessId: string,
) {
  await requireBusinessPermission(actor, businessId, "expenses.view");
  return db.transaction(async (tx) => {
    const paidExpenses = await tx
      .select({
        id: expenses.id,
        amount: expenses.amount,
        status: expenses.status,
        paymentStatus: expenses.paymentStatus,
        fundingTreatment: expenses.fundingTreatment,
        revisionNumber: expenses.revisionNumber,
      })
      .from(expenses)
      .where(
        and(
          eq(expenses.businessId, businessId),
          sql`${expenses.status} IN ('approved', 'posted')`,
        ),
      );
    if (paidExpenses.length === 0) {
      return [];
    }

    const allocations = await tx
      .select()
      .from(expenseAllocations)
      .where(
        and(
          eq(expenseAllocations.businessId, businessId),
          inArray(
            expenseAllocations.expenseId,
            paidExpenses.map((expense) => expense.id),
          ),
        ),
      );
    const paymentRows = await tx
      .select({
        id: expensePayments.id,
        expenseId: expensePayments.expenseId,
        paidByUserId: expensePayments.paidByUserId,
        amount: expensePayments.amount,
        paymentSource: expensePayments.paymentSource,
      })
      .from(expensePayments)
      .where(
        and(
          eq(expensePayments.businessId, businessId),
          inArray(
            expensePayments.expenseId,
            paidExpenses.map((expense) => expense.id),
          ),
        ),
      );
    const paymentReversals =
      paymentRows.length === 0
        ? []
        : await tx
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
                  paymentRows.map((payment) => payment.id),
                ),
              ),
            );
    const reimbursementPayments = await tx
      .select({
        id: founderReimbursementPayments.id,
        expenseId: founderReimbursementPayments.expenseId,
      })
      .from(founderReimbursementPayments)
      .where(
        and(
          eq(founderReimbursementPayments.businessId, businessId),
          inArray(
            founderReimbursementPayments.expenseId,
            paidExpenses.map((expense) => expense.id),
          ),
        ),
      );

    const result = [];
    for (const expense of paidExpenses) {
      const currentAllocations = allocations
        .filter(
          (allocation) =>
            allocation.expenseId === expense.id &&
            allocation.expenseRevisionNumber === expense.revisionNumber,
        )
        .sort((left, right) => left.allocationOrder - right.allocationOrder);
      const personalPayments = paymentRows.filter(
        (payment) =>
          payment.expenseId === expense.id &&
          payment.paymentSource === "personal_funds",
      );
      const personalPaidByFounder = new Map<string, bigint>();
      for (const payment of personalPayments) {
        const reversedMinor = paymentReversals
          .filter((reversal) => reversal.paymentId === payment.id)
          .reduce(
            (total, reversal) =>
              total + parseDecimalToScaledBigInt(reversal.amount, 2),
            0n,
          );
        const netMinor =
          parseDecimalToScaledBigInt(payment.amount, 2) - reversedMinor;
        if (netMinor < 0n) {
          throw new Error(
            "Conflict: payment reversals exceed the original payment amount",
          );
        }
        personalPaidByFounder.set(
          payment.paidByUserId,
          (personalPaidByFounder.get(payment.paidByUserId) ?? 0n) + netMinor,
        );
      }

      let totalPersonalPaidMinor = 0n;
      let reimbursementMinor = 0n;
      let founderLoanMinor = 0n;
      let capitalContributionMinor = 0n;
      const founderRows = [];
      for (const allocation of currentAllocations) {
        const personalPaidMinor =
          personalPaidByFounder.get(allocation.founderUserId) ?? 0n;
        totalPersonalPaidMinor += personalPaidMinor;
        const [payable, loan, capital] = await Promise.all([
          getFounderExpenseAccountBalance(
            tx,
            businessId,
            expense.id,
            allocation.founderUserId,
            "founder_reimbursement_payable",
          ),
          getFounderExpenseAccountBalance(
            tx,
            businessId,
            expense.id,
            allocation.founderUserId,
            "founder_loans_payable",
          ),
          getFounderExpenseAccountBalance(
            tx,
            businessId,
            expense.id,
            allocation.founderUserId,
            "founder_capital_contributions",
          ),
        ]);
        if (payable.balanceMinor < 0n || loan.balanceMinor < 0n) {
          throw new Error(
            "Conflict: founder payable subledger has a negative balance",
          );
        }
        reimbursementMinor += payable.balanceMinor;
        founderLoanMinor += loan.balanceMinor;
        capitalContributionMinor += capital.balanceMinor;
        founderRows.push({
          userId: allocation.founderUserId,
          founderName: allocation.founderNameSnapshot,
          ownShare: allocation.allocationAmount,
          personalPaid: formatScaledBigIntToDecimal(personalPaidMinor, 2),
          netPosition: formatScaledBigIntToDecimal(
            personalPaidMinor -
              parseDecimalToScaledBigInt(allocation.allocationAmount, 2),
            2,
          ),
          reimbursementPayable: payable.balance,
          founderLoanPayable: loan.balance,
          capitalContribution: capital.balance,
        });
      }
      result.push({
        expenseId: expense.id,
        expenseStatus: expense.status,
        paymentStatus: expense.paymentStatus,
        expenseAmount: expense.amount,
        fundingTreatment: expense.fundingTreatment,
        allocationStatus:
          currentAllocations.length === 3 ? "snapshotted" : "not_snapshotted",
        allocations: founderRows,
        totalPersonalPaid: formatScaledBigIntToDecimal(
          totalPersonalPaidMinor,
          2,
        ),
        companyReimbursementObligation: formatScaledBigIntToDecimal(
          reimbursementMinor,
          2,
        ),
        founderLoanObligation: formatScaledBigIntToDecimal(
          founderLoanMinor,
          2,
        ),
        capitalContributions: formatScaledBigIntToDecimal(
          capitalContributionMinor,
          2,
        ),
        settledPersonalPaid: formatScaledBigIntToDecimal(
          capitalContributionMinor,
          2,
        ),
        reimbursementPayments: reimbursementPayments.filter(
          (payment) => payment.expenseId === expense.id,
        ).length,
      });
    }
    return result;
  });
}

export async function listExpenseReimbursementReversals(
  actor: AuthenticatedContext,
  businessId: string,
  reimbursementPaymentId: string,
) {
  await requireBusinessPermission(actor, businessId, "expenses.view");
  const rows = await db
    .select()
    .from(founderReimbursementPaymentReversals)
    .where(
      and(
        eq(founderReimbursementPaymentReversals.businessId, businessId),
        eq(
          founderReimbursementPaymentReversals.reimbursementPaymentId,
          reimbursementPaymentId,
        ),
      ),
    );
  return rows.map(withoutIdempotencyDetails);
}
