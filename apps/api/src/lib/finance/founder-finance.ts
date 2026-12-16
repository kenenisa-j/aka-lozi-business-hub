import { and, asc, desc, eq, inArray, sql } from "drizzle-orm";
import { db } from "@/db";
import {
  businessMembers,
  businesses,
  chartOfAccounts,
  founderFinanceApprovals,
  founderFinanceTransactions,
  financialAccounts,
  journalEntries,
  journalEntryLines,
  profiles,
} from "@/db/schema";
import {
  requireBusinessPermission,
  requireBusinessRole,
  writeAuditLog,
  type AuthenticatedContext,
  type DbExecutor,
} from "@/lib/auth/authorization";
import {
  postJournalEntryInTransaction,
  reverseJournalEntryInTransaction,
} from "@/lib/finance/ledger";
import {
  formatScaledBigIntToDecimal,
  parseDecimalToScaledBigInt,
} from "@/lib/finance/money";
import {
  hashCanonicalRequest,
  normalizePaymentAmount,
} from "@/lib/finance/payment-integrity";
import {
  buildFounderFinanceJournalLines,
  financialAccountRequired,
  founderRequiredForTransaction,
  getOutstandingAmountMinor,
  relatedTransactionRequired,
  type FounderFinanceJournalAccounts,
  type FounderFinanceTransactionType,
} from "@/lib/finance/founder-finance-rules";

type Transaction = Parameters<Parameters<typeof db.transaction>[0]>[0];
type FounderFinanceTransaction =
  typeof founderFinanceTransactions.$inferSelect;
type CreateTransactionInput = {
  businessId: string;
  transactionType: Exclude<FounderFinanceTransactionType, "reversal">;
  founderUserId: string | null;
  relatedTransactionId: string | null;
  financialAccountId: string | null;
  amount: string;
  transactionDate: string;
  description: string;
  counterparty: string | null;
  paymentMethod:
    | "cash"
    | "bank_transfer"
    | "mobile_money"
    | "other"
    | null;
  externalReference: string | null;
  notes: string | null;
  idempotencyKey: string;
};

const systemAccountTypes = {
  business_loans_payable: "liability",
  founder_advances_receivable: "asset",
  founder_capital_contributions: "equity",
  founder_distributions: "equity",
  founder_loans_payable: "liability",
  founder_salary_expense: "expense",
  founder_salary_payable: "liability",
  founder_withdrawals: "equity",
  founder_reimbursement_payable: "liability",
} as const;

const founderBalanceAccountKeys = [
  "founder_advances_receivable",
  "founder_capital_contributions",
  "founder_distributions",
  "founder_loans_payable",
  "founder_reimbursement_payable",
  "founder_salary_payable",
  "founder_withdrawals",
] as const;

function withoutPrivateFields<T extends {
  idempotencyKey: string;
  requestHash: string;
}>(record: T) {
  const { idempotencyKey: _idempotencyKey, requestHash: _requestHash, ...safe } =
    record;
  return safe;
}

function cleanText(
  value: string | null,
  name: string,
  maxLength: number,
): string | null {
  const normalized = value?.trim() || null;
  if (normalized && normalized.length > maxLength) {
    throw new Error(`Conflict: ${name} must be ${maxLength} characters or fewer`);
  }
  return normalized;
}

function assertValidDate(value: string): string {
  const parsed = new Date(`${value}T00:00:00.000Z`);
  if (
    !/^\d{4}-\d{2}-\d{2}$/.test(value) ||
    Number.isNaN(parsed.getTime()) ||
    parsed.toISOString().slice(0, 10) !== value
  ) {
    throw new Error("Conflict: transaction date must be a valid YYYY-MM-DD date");
  }
  return value;
}

function normalizeCreateInput(input: CreateTransactionInput) {
  const idempotencyKey = input.idempotencyKey.trim();
  if (!idempotencyKey || idempotencyKey.length > 200) {
    throw new Error("Conflict: idempotency key must be 1 to 200 characters");
  }
  const amount = normalizePaymentAmount(input.amount);
  const transactionDate = assertValidDate(input.transactionDate);
  const description = input.description.trim();
  if (!description || description.length > 4000) {
    throw new Error("Conflict: description must be 1 to 4000 characters");
  }
  const counterparty = cleanText(input.counterparty, "counterparty", 500);
  const externalReference = cleanText(
    input.externalReference,
    "external reference",
    500,
  );
  const notes = cleanText(input.notes, "notes", 4000);
  if (founderRequiredForTransaction(input.transactionType) && !input.founderUserId) {
    throw new Error("Conflict: this transaction type requires a founder");
  }
  if (
    !founderRequiredForTransaction(input.transactionType) &&
    input.founderUserId !== null
  ) {
    throw new Error("Conflict: this transaction type cannot reference a founder");
  }
  if (
    relatedTransactionRequired(input.transactionType) !==
    Boolean(input.relatedTransactionId)
  ) {
    throw new Error(
      relatedTransactionRequired(input.transactionType)
        ? "Conflict: a related transaction is required"
        : "Conflict: this transaction type cannot reference another transaction",
    );
  }
  const needsFinancialAccount = financialAccountRequired(
    input.transactionType,
  );
  if (
    (needsFinancialAccount &&
      (!input.financialAccountId || !input.paymentMethod)) ||
    (!needsFinancialAccount &&
      (input.financialAccountId !== null || input.paymentMethod !== null))
  ) {
    throw new Error(
      needsFinancialAccount
        ? "Conflict: a financial account and payment method are required"
        : "Conflict: this transaction type cannot reference a financial account",
    );
  }
  return {
    ...input,
    amount,
    transactionDate,
    description,
    counterparty,
    externalReference,
    notes,
    idempotencyKey,
  };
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

async function getActiveFounders(
  tx: Transaction,
  businessId: string,
  actorUserId: string,
) {
  const founders = await tx
    .select({
      userId: businessMembers.userId,
      ownershipShares: businessMembers.ownershipShares,
    })
    .from(businessMembers)
    .where(
      and(
        eq(businessMembers.businessId, businessId),
        eq(businessMembers.role, "partner"),
        eq(businessMembers.status, "active"),
      ),
    )
    .orderBy(asc(businessMembers.userId))
    .for("update");

  if (
    founders.length !== 3 ||
    founders.some((founder) => founder.ownershipShares !== 1) ||
    !founders.some((founder) => founder.userId === actorUserId)
  ) {
    throw new Error(
      "Conflict: founder finance requires exactly three active equal-share founders",
    );
  }
  return founders;
}

async function getTransactionApprovals(
  executor: DbExecutor,
  businessId: string,
  transactionId: string,
) {
  return executor
    .select({
      id: founderFinanceApprovals.id,
      founderUserId: founderFinanceApprovals.founderUserId,
      decision: founderFinanceApprovals.decision,
      comment: founderFinanceApprovals.comment,
      decidedAt: founderFinanceApprovals.decidedAt,
      createdAt: founderFinanceApprovals.createdAt,
    })
    .from(founderFinanceApprovals)
    .where(
      and(
        eq(founderFinanceApprovals.businessId, businessId),
        eq(founderFinanceApprovals.transactionId, transactionId),
      ),
    )
    .orderBy(asc(founderFinanceApprovals.founderUserId));
}

async function getTransactionResult(
  tx: Transaction,
  transaction: FounderFinanceTransaction,
) {
  const approvals = await getTransactionApprovals(
    tx,
    transaction.businessId,
    transaction.id,
  );
  return {
    transaction: withoutPrivateFields(transaction),
    approvals,
  };
}

async function findExistingByIdempotencyKey(
  tx: Transaction,
  actor: AuthenticatedContext,
  businessId: string,
  idempotencyKey: string,
  requestHash: string,
) {
  const [existing] = await tx
    .select()
    .from(founderFinanceTransactions)
    .where(
      and(
        eq(founderFinanceTransactions.businessId, businessId),
        eq(founderFinanceTransactions.idempotencyKey, idempotencyKey),
      ),
    )
    .for("update")
    .limit(1);
  if (!existing) {
    return null;
  }
  if (
    existing.createdByUserId !== actor.userId ||
    existing.requestHash !== requestHash
  ) {
    throw new Error(
      "Conflict: idempotency key was reused by another actor or with different transaction data",
    );
  }
  return getTransactionResult(tx, existing);
}

async function assertRelatedTransactionOutstanding(
  tx: Transaction,
  businessId: string,
  transactionType: FounderFinanceTransactionType,
  amount: string,
  relatedTransactionId: string,
  founderUserId: string | null,
) {
  const [source] = await tx
    .select()
    .from(founderFinanceTransactions)
    .where(
      and(
        eq(founderFinanceTransactions.id, relatedTransactionId),
        eq(founderFinanceTransactions.businessId, businessId),
      ),
    )
    .for("update");
  if (!source || source.status !== "posted") {
    throw new Error("Conflict: related founder finance transaction is not posted");
  }

  const expectedSources: Partial<
    Record<FounderFinanceTransactionType, FounderFinanceTransactionType>
  > = {
    business_loan_repayment: "business_loan_received",
    founder_loan_repayment: "founder_loan",
    founder_advance_repayment: "founder_advance",
    founder_salary_payment: "founder_salary_accrual",
  };
  if (
    source.transactionType !== expectedSources[transactionType] ||
    (transactionType !== "business_loan_repayment" &&
      source.founderUserId !== founderUserId) ||
    (transactionType === "business_loan_repayment" && founderUserId !== null)
  ) {
    throw new Error("Conflict: related transaction type or founder does not match");
  }

  const settlements = await tx
    .select({ amount: founderFinanceTransactions.amount })
    .from(founderFinanceTransactions)
    .where(
      and(
        eq(founderFinanceTransactions.businessId, businessId),
        eq(founderFinanceTransactions.relatedTransactionId, source.id),
        eq(founderFinanceTransactions.transactionType, transactionType),
        eq(founderFinanceTransactions.status, "posted"),
      ),
    );
  const outstanding = getOutstandingAmountMinor(
    source.amount,
    settlements.map((settlement) => settlement.amount),
  );
  if (parseDecimalToScaledBigInt(amount, 2) > outstanding) {
    throw new Error("Conflict: settlement exceeds the outstanding balance");
  }
}

async function validateFinancialAccount(
  tx: Transaction,
  businessId: string,
  financialAccountId: string | null,
  required: boolean,
) {
  if (!required) {
    return null;
  }
  if (!financialAccountId) {
    throw new Error("Conflict: an active financial account is required");
  }
  const [account] = await tx
    .select({
      financialAccountId: financialAccounts.id,
      financialAccountActive: financialAccounts.isActive,
      currency: financialAccounts.currency,
      ledgerAccountId: chartOfAccounts.id,
      ledgerAccountType: chartOfAccounts.accountType,
      ledgerAccountActive: chartOfAccounts.isActive,
    })
    .from(financialAccounts)
    .innerJoin(
      chartOfAccounts,
      and(
        eq(financialAccounts.ledgerAccountId, chartOfAccounts.id),
        eq(financialAccounts.businessId, chartOfAccounts.businessId),
      ),
    )
    .where(
      and(
        eq(financialAccounts.id, financialAccountId),
        eq(financialAccounts.businessId, businessId),
      ),
    )
    .for("update");
  if (
    !account ||
    !account.financialAccountActive ||
    account.currency !== "ETB" ||
    !account.ledgerAccountActive ||
    account.ledgerAccountType !== "asset"
  ) {
    throw new Error(
      "Conflict: financial account must be active, ETB, business-owned, and mapped to an active asset account",
    );
  }
  return account.ledgerAccountId;
}

async function getFounderFinanceJournalAccounts(
  tx: Transaction,
  businessId: string,
): Promise<FounderFinanceJournalAccounts> {
  const keys = Object.keys(systemAccountTypes);
  const rows = await tx
    .select({
      systemKey: chartOfAccounts.systemKey,
      id: chartOfAccounts.id,
      accountType: chartOfAccounts.accountType,
      isActive: chartOfAccounts.isActive,
    })
    .from(chartOfAccounts)
    .where(
      and(
        eq(chartOfAccounts.businessId, businessId),
        inArray(chartOfAccounts.systemKey, keys),
      ),
    );
  const accounts = new Map(rows.map((row) => [row.systemKey, row]));
  for (const [systemKey, accountType] of Object.entries(systemAccountTypes)) {
    const account = accounts.get(systemKey);
    if (!account || !account.isActive || account.accountType !== accountType) {
      throw new Error(
        `Conflict: active ${systemKey} chart-of-accounts mapping is required`,
      );
    }
  }
  const getId = (systemKey: string) => {
    const account = accounts.get(systemKey);
    if (!account) {
      throw new Error(`Conflict: ${systemKey} chart-of-accounts mapping is required`);
    }
    return account.id;
  };
  return {
    businessLoansPayable: getId("business_loans_payable"),
    founderAdvancesReceivable: getId("founder_advances_receivable"),
    founderCapitalContributions: getId("founder_capital_contributions"),
    founderDistributions: getId("founder_distributions"),
    founderLoansPayable: getId("founder_loans_payable"),
    founderSalaryExpense: getId("founder_salary_expense"),
    founderSalaryPayable: getId("founder_salary_payable"),
    founderWithdrawals: getId("founder_withdrawals"),
  };
}

async function insertApprovals(
  tx: Transaction,
  businessId: string,
  transactionId: string,
  actorUserId: string,
) {
  const founders = await getActiveFounders(tx, businessId, actorUserId);
  await tx.insert(founderFinanceApprovals).values(
    founders.map((founder) => ({
      businessId,
      transactionId,
      founderUserId: founder.userId,
      decision: "pending" as const,
    })),
  );
}

function requestHashForCreate(
  actor: AuthenticatedContext,
  input: ReturnType<typeof normalizeCreateInput>,
) {
  return hashCanonicalRequest({
    operation: "founder_finance.create",
    actorUserId: actor.userId,
    businessId: input.businessId,
    transactionType: input.transactionType,
    founderUserId: input.founderUserId,
    relatedTransactionId: input.relatedTransactionId,
    financialAccountId: input.financialAccountId,
    amount: input.amount,
    transactionDate: input.transactionDate,
    description: input.description,
    counterparty: input.counterparty,
    paymentMethod: input.paymentMethod,
    externalReference: input.externalReference,
    notes: input.notes,
    idempotencyKey: input.idempotencyKey,
  });
}

export async function createFounderFinanceTransaction(
  actor: AuthenticatedContext,
  rawInput: CreateTransactionInput,
) {
  const input = normalizeCreateInput(rawInput);
  const requestHash = requestHashForCreate(actor, input);
  return db.transaction(async (tx) => {
    await lockBusinessAndRequirePartner(tx, actor, input.businessId);
    const existing = await findExistingByIdempotencyKey(
      tx,
      actor,
      input.businessId,
      input.idempotencyKey,
      requestHash,
    );
    if (existing) {
      return { ...existing, idempotent: true };
    }

    await getActiveFounders(tx, input.businessId, actor.userId);
    if (input.founderUserId) {
      const [founder] = await tx
        .select({ userId: businessMembers.userId })
        .from(businessMembers)
        .where(
          and(
            eq(businessMembers.businessId, input.businessId),
            eq(businessMembers.userId, input.founderUserId),
            eq(businessMembers.role, "partner"),
            eq(businessMembers.status, "active"),
            eq(businessMembers.ownershipShares, 1),
          ),
        )
        .for("update");
      if (!founder) {
        throw new Error("Conflict: founder must be active in this business");
      }
    }

    await validateFinancialAccount(
      tx,
      input.businessId,
      input.financialAccountId,
      financialAccountRequired(input.transactionType),
    );
    if (input.relatedTransactionId) {
      await assertRelatedTransactionOutstanding(
        tx,
        input.businessId,
        input.transactionType,
        input.amount,
        input.relatedTransactionId,
        input.founderUserId,
      );
    }

    const [transaction] = await tx
      .insert(founderFinanceTransactions)
      .values({
        ...input,
        requestHash,
        createdByUserId: actor.userId,
      })
      .returning();
    await insertApprovals(
      tx,
      input.businessId,
      transaction.id,
      actor.userId,
    );
    await writeAuditLog(
      actor,
      {
        businessId: input.businessId,
        action: "founder_finance.transaction_submitted",
        entityType: "founder_finance_transaction",
        entityId: transaction.id,
        newValues: {
          transactionType: transaction.transactionType,
          amount: transaction.amount,
          currency: transaction.currency,
          founderUserId: transaction.founderUserId,
          relatedTransactionId: transaction.relatedTransactionId,
          financialAccountId: transaction.financialAccountId,
          status: transaction.status,
        },
        metadata: { requestHash, idempotencyKey: input.idempotencyKey },
      },
      tx,
    );
    return {
      ...(await getTransactionResult(tx, transaction)),
      idempotent: false,
    };
  });
}

function addAmount(
  balances: Map<string, Map<string, bigint>>,
  founderUserId: string,
  systemKey: string,
  amount: bigint,
) {
  const founderBalances = balances.get(founderUserId) ?? new Map<string, bigint>();
  founderBalances.set(
    systemKey,
    (founderBalances.get(systemKey) ?? 0n) + amount,
  );
  balances.set(founderUserId, founderBalances);
}

async function postApprovedTransaction(
  tx: Transaction,
  actor: AuthenticatedContext,
  transaction: FounderFinanceTransaction,
) {
  let resultEntryId: string;
  if (transaction.transactionType === "reversal") {
    if (!transaction.relatedTransactionId) {
      throw new Error("Conflict: reversal source transaction is missing");
    }
    const [source] = await tx
      .select()
      .from(founderFinanceTransactions)
      .where(
        and(
          eq(founderFinanceTransactions.id, transaction.relatedTransactionId),
          eq(founderFinanceTransactions.businessId, transaction.businessId),
        ),
      )
      .for("update");
    if (
      !source ||
      source.status !== "posted" ||
      !source.resultJournalEntryId ||
      source.transactionType === "reversal"
    ) {
      throw new Error("Conflict: only an unreversed posted transaction can be reversed");
    }
    const reversal = await reverseJournalEntryInTransaction(tx, actor, {
      businessId: transaction.businessId,
      journalEntryId: source.resultJournalEntryId,
      reason: transaction.notes ?? `Reversal of ${source.description}`,
      idempotencyKey: `founder-finance-reversal:${transaction.id}`,
      allowSystemSource: true,
    });
    resultEntryId = reversal.entry.id;
  } else {
    const financialLedgerAccountId = await validateFinancialAccount(
      tx,
      transaction.businessId,
      transaction.financialAccountId,
      financialAccountRequired(transaction.transactionType),
    );
    if (
      transaction.relatedTransactionId &&
      relatedTransactionRequired(transaction.transactionType)
    ) {
      await assertRelatedTransactionOutstanding(
        tx,
        transaction.businessId,
        transaction.transactionType,
        transaction.amount,
        transaction.relatedTransactionId,
        transaction.founderUserId,
      );
    }
    const accounts = await getFounderFinanceJournalAccounts(
      tx,
      transaction.businessId,
    );
    const lines = buildFounderFinanceJournalLines(
      {
        transactionType: transaction.transactionType,
        amount: transaction.amount,
        founderUserId: transaction.founderUserId,
        financialAccountId: transaction.financialAccountId,
        financialLedgerAccountId,
      },
      accounts,
    );
    const result = await postJournalEntryInTransaction(tx, actor, {
      businessId: transaction.businessId,
      entryDate: transaction.transactionDate,
      description: transaction.description,
      lines,
      idempotencyKey: `founder-finance:${transaction.id}`,
      sourceEvent: {
        type: "founder_finance_transaction",
        id: transaction.id,
      },
    });
    resultEntryId = result.entry.id;
  }

  const [posted] = await tx
    .update(founderFinanceTransactions)
    .set({
      status: "posted",
      resultJournalEntryId: resultEntryId,
      postedByUserId: actor.userId,
      postedAt: new Date(),
      updatedAt: new Date(),
    })
    .where(
      and(
        eq(founderFinanceTransactions.id, transaction.id),
        eq(founderFinanceTransactions.businessId, transaction.businessId),
        eq(founderFinanceTransactions.status, "pending_approval"),
      ),
    )
    .returning();
  if (!posted) {
    throw new Error("Conflict: founder finance transaction could not be posted");
  }

  if (
    transaction.transactionType === "reversal" &&
    transaction.relatedTransactionId
  ) {
    const [reversedSource] = await tx
      .update(founderFinanceTransactions)
      .set({ status: "reversed", updatedAt: new Date() })
      .where(
        and(
          eq(
            founderFinanceTransactions.id,
            transaction.relatedTransactionId,
          ),
          eq(founderFinanceTransactions.businessId, transaction.businessId),
          eq(founderFinanceTransactions.status, "posted"),
        ),
      )
      .returning();
    if (!reversedSource) {
      throw new Error("Conflict: original transaction could not be marked reversed");
    }
  }

  await writeAuditLog(
    actor,
    {
      businessId: transaction.businessId,
      action: "founder_finance.transaction_posted",
      entityType: "founder_finance_transaction",
      entityId: posted.id,
      oldValues: { status: transaction.status },
      newValues: {
        status: posted.status,
        resultJournalEntryId: posted.resultJournalEntryId,
        transactionType: posted.transactionType,
        amount: posted.amount,
      },
    },
    tx,
  );

  return posted;
}

export async function decideFounderFinanceApproval(
  actor: AuthenticatedContext,
  input: {
    businessId: string;
    transactionId: string;
    decision: "approved" | "rejected";
    comment: string | null;
  },
) {
  const comment = cleanText(input.comment, "approval comment", 4000);
  return db.transaction(async (tx) => {
    await lockBusinessAndRequirePartner(tx, actor, input.businessId);
    const [transaction] = await tx
      .select()
      .from(founderFinanceTransactions)
      .where(
        and(
          eq(founderFinanceTransactions.id, input.transactionId),
          eq(founderFinanceTransactions.businessId, input.businessId),
        ),
      )
      .for("update");
    if (!transaction) {
      throw new Error("Not found: founder finance transaction not found");
    }
    const [approval] = await tx
      .select()
      .from(founderFinanceApprovals)
      .where(
        and(
          eq(founderFinanceApprovals.transactionId, transaction.id),
          eq(founderFinanceApprovals.businessId, input.businessId),
          eq(founderFinanceApprovals.founderUserId, actor.userId),
        ),
      )
      .for("update");
    if (!approval) {
      throw new Error("Forbidden: actor is not an approver for this transaction");
    }

    if (approval.decision !== "pending") {
      if (approval.decision !== input.decision || approval.comment !== comment) {
        throw new Error("Conflict: founder approval decision is immutable");
      }
      return {
        ...(await getTransactionResult(tx, transaction)),
        idempotent: true,
      };
    }
    if (transaction.status !== "pending_approval") {
      throw new Error("Conflict: founder finance approval round is already closed");
    }

    const [updatedApproval] = await tx
      .update(founderFinanceApprovals)
      .set({
        decision: input.decision,
        comment,
        decidedAt: new Date(),
        updatedAt: new Date(),
      })
      .where(eq(founderFinanceApprovals.id, approval.id))
      .returning();
    await writeAuditLog(
      actor,
      {
        businessId: input.businessId,
        action: `founder_finance.approval_${input.decision}`,
        entityType: "founder_finance_approval",
        entityId: approval.id,
        oldValues: { decision: "pending" },
        newValues: {
          decision: updatedApproval.decision,
          transactionId: transaction.id,
          comment,
        },
      },
      tx,
    );

    if (input.decision === "rejected") {
      const [rejected] = await tx
        .update(founderFinanceTransactions)
        .set({ status: "rejected", updatedAt: new Date() })
        .where(
          and(
            eq(founderFinanceTransactions.id, transaction.id),
            eq(founderFinanceTransactions.businessId, input.businessId),
            eq(founderFinanceTransactions.status, "pending_approval"),
          ),
        )
        .returning();
      if (!rejected) {
        throw new Error("Conflict: transaction could not be rejected");
      }
      await writeAuditLog(
        actor,
        {
          businessId: input.businessId,
          action: "founder_finance.transaction_rejected",
          entityType: "founder_finance_transaction",
          entityId: rejected.id,
          oldValues: { status: transaction.status },
          newValues: { status: rejected.status },
        },
        tx,
      );
      return {
        ...(await getTransactionResult(tx, rejected)),
        idempotent: false,
      };
    }

    const approvals = await getTransactionApprovals(
      tx,
      input.businessId,
      transaction.id,
    );
    if (approvals.every((item) => item.decision === "approved")) {
      const posted = await postApprovedTransaction(tx, actor, transaction);
      return {
        ...(await getTransactionResult(tx, posted)),
        idempotent: false,
      };
    }
    return {
      ...(await getTransactionResult(tx, transaction)),
      idempotent: false,
    };
  });
}

function todayInAddisAbaba(): string {
  const values = new Map(
    new Intl.DateTimeFormat("en-CA", {
      timeZone: "Africa/Addis_Ababa",
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
    })
      .formatToParts(new Date())
      .map((part) => [part.type, part.value]),
  );
  return `${values.get("year")}-${values.get("month")}-${values.get("day")}`;
}

export async function requestFounderFinanceReversal(
  actor: AuthenticatedContext,
  input: {
    businessId: string;
    transactionId: string;
    reason: string;
    idempotencyKey: string;
  },
) {
  const reason = input.reason.trim();
  const idempotencyKey = input.idempotencyKey.trim();
  if (!reason || reason.length > 4000) {
    throw new Error("Conflict: reversal reason must be 1 to 4000 characters");
  }
  if (!idempotencyKey || idempotencyKey.length > 200) {
    throw new Error("Conflict: idempotency key must be 1 to 200 characters");
  }
  const requestHash = hashCanonicalRequest({
    operation: "founder_finance.reversal_request",
    actorUserId: actor.userId,
    businessId: input.businessId,
    transactionId: input.transactionId,
    reason,
    idempotencyKey,
  });

  return db.transaction(async (tx) => {
    await lockBusinessAndRequirePartner(tx, actor, input.businessId);
    const existing = await findExistingByIdempotencyKey(
      tx,
      actor,
      input.businessId,
      idempotencyKey,
      requestHash,
    );
    if (existing) {
      return { ...existing, idempotent: true };
    }
    const [source] = await tx
      .select()
      .from(founderFinanceTransactions)
      .where(
        and(
          eq(founderFinanceTransactions.id, input.transactionId),
          eq(founderFinanceTransactions.businessId, input.businessId),
        ),
      )
      .for("update");
    if (
      !source ||
      source.status !== "posted" ||
      source.transactionType === "reversal" ||
      !source.resultJournalEntryId
    ) {
      throw new Error("Conflict: only an unreversed posted transaction can be reversed");
    }
    const [prior] = await tx
      .select({ id: founderFinanceTransactions.id })
      .from(founderFinanceTransactions)
      .where(
        and(
          eq(founderFinanceTransactions.businessId, input.businessId),
          eq(founderFinanceTransactions.relatedTransactionId, source.id),
          eq(founderFinanceTransactions.transactionType, "reversal"),
          inArray(founderFinanceTransactions.status, [
            "pending_approval",
            "posted",
          ]),
        ),
      )
      .limit(1);
    if (prior) {
      throw new Error("Conflict: a reversal request is already active");
    }

    await getActiveFounders(tx, input.businessId, actor.userId);
    const [reversalRequest] = await tx
      .insert(founderFinanceTransactions)
      .values({
        businessId: input.businessId,
        founderUserId: source.founderUserId,
        relatedTransactionId: source.id,
        financialAccountId: null,
        transactionType: "reversal",
        amount: source.amount,
        currency: source.currency,
        transactionDate: todayInAddisAbaba(),
        description: `Reversal of: ${source.description}`.slice(0, 4000),
        counterparty: source.counterparty,
        paymentMethod: null,
        externalReference: source.externalReference,
        notes: reason,
        idempotencyKey,
        requestHash,
        createdByUserId: actor.userId,
      })
      .returning();
    await insertApprovals(
      tx,
      input.businessId,
      reversalRequest.id,
      actor.userId,
    );
    await writeAuditLog(
      actor,
      {
        businessId: input.businessId,
        action: "founder_finance.reversal_requested",
        entityType: "founder_finance_transaction",
        entityId: reversalRequest.id,
        newValues: {
          originalTransactionId: source.id,
          amount: source.amount,
          status: reversalRequest.status,
          reason,
        },
        metadata: { requestHash, idempotencyKey },
      },
      tx,
    );
    return {
      ...(await getTransactionResult(tx, reversalRequest)),
      idempotent: false,
    };
  });
}

export async function listFounderFinanceTransactions(
  actor: AuthenticatedContext,
  input: {
    businessId: string;
    status?: "pending_approval" | "rejected" | "posted" | "reversed";
    founderUserId?: string;
    transactionType?: FounderFinanceTransactionType;
    limit?: number;
  },
) {
  await requireBusinessPermission(actor, input.businessId, "finance.view");
  const conditions = [eq(founderFinanceTransactions.businessId, input.businessId)];
  if (input.status) {
    conditions.push(eq(founderFinanceTransactions.status, input.status));
  }
  if (input.founderUserId) {
    conditions.push(eq(founderFinanceTransactions.founderUserId, input.founderUserId));
  }
  if (input.transactionType) {
    conditions.push(
      eq(founderFinanceTransactions.transactionType, input.transactionType),
    );
  }
  const rows = await db
    .select()
    .from(founderFinanceTransactions)
    .where(and(...conditions))
    .orderBy(desc(founderFinanceTransactions.transactionDate), desc(founderFinanceTransactions.createdAt))
    .limit(Math.min(Math.max(input.limit ?? 50, 1), 100));
  return rows.map(withoutPrivateFields);
}

export async function getFounderFinanceTransaction(
  actor: AuthenticatedContext,
  businessId: string,
  transactionId: string,
) {
  await requireBusinessPermission(actor, businessId, "finance.view");
  const [transaction] = await db
    .select()
    .from(founderFinanceTransactions)
    .where(
      and(
        eq(founderFinanceTransactions.businessId, businessId),
        eq(founderFinanceTransactions.id, transactionId),
      ),
    )
    .limit(1);
  if (!transaction) {
    throw new Error("Not found: founder finance transaction not found");
  }
  const approvals = await getTransactionApprovals(
    db,
    businessId,
    transactionId,
  );
  return { transaction: withoutPrivateFields(transaction), approvals };
}

export async function getFounderFinanceBalances(
  actor: AuthenticatedContext,
  businessId: string,
) {
  await requireBusinessPermission(actor, businessId, "finance.view");
  const [members, ledgerRows] = await Promise.all([
    db
      .select({ userId: businessMembers.userId })
      .from(businessMembers)
      .where(
        and(
          eq(businessMembers.businessId, businessId),
          eq(businessMembers.role, "partner"),
          eq(businessMembers.status, "active"),
        ),
      ),
    db
      .select({
        founderUserId: journalEntryLines.founderUserId,
        systemKey: chartOfAccounts.systemKey,
        debitAmount: journalEntryLines.debitAmount,
        creditAmount: journalEntryLines.creditAmount,
      })
      .from(journalEntryLines)
      .innerJoin(
        journalEntries,
        and(
          eq(journalEntryLines.journalEntryId, journalEntries.id),
          eq(journalEntryLines.businessId, journalEntries.businessId),
        ),
      )
      .innerJoin(
        chartOfAccounts,
        and(
          eq(journalEntryLines.accountId, chartOfAccounts.id),
          eq(journalEntryLines.businessId, chartOfAccounts.businessId),
        ),
      )
      .where(
        and(
          eq(journalEntryLines.businessId, businessId),
          eq(journalEntries.status, "posted"),
          inArray(chartOfAccounts.systemKey, [...founderBalanceAccountKeys]),
          sql`${journalEntryLines.founderUserId} IS NOT NULL`,
        ),
      ),
  ]);
  const balances = new Map<string, Map<string, bigint>>();
  const founderIds = new Set(members.map((member) => member.userId));
  for (const row of ledgerRows) {
    if (!row.founderUserId || !row.systemKey) {
      continue;
    }
    founderIds.add(row.founderUserId);
    const debit = parseDecimalToScaledBigInt(row.debitAmount, 2);
    const credit = parseDecimalToScaledBigInt(row.creditAmount, 2);
    const isDebitNormal = row.systemKey === "founder_advances_receivable" ||
      row.systemKey === "founder_withdrawals" ||
      row.systemKey === "founder_distributions";
    addAmount(
      balances,
      row.founderUserId,
      row.systemKey,
      isDebitNormal ? debit - credit : credit - debit,
    );
  }

  const ids = [...founderIds];
  const profileRows = ids.length
    ? await db
        .select({ id: profiles.id, fullName: profiles.fullName })
        .from(profiles)
        .where(inArray(profiles.id, ids))
    : [];
  const names = new Map(profileRows.map((profile) => [profile.id, profile.fullName]));
  const founders = ids.sort().map((founderUserId) => {
    const values = balances.get(founderUserId);
    const get = (key: string) => values?.get(key) ?? 0n;
    const founderLoansPayable = get("founder_loans_payable");
    const reimbursementPayable = get("founder_reimbursement_payable");
    const salaryPayable = get("founder_salary_payable");
    const totalPayable =
      founderLoansPayable + reimbursementPayable + salaryPayable;
    const advancesReceivable = get("founder_advances_receivable");
    return {
      founderUserId,
      founderName: names.get(founderUserId) ?? null,
      capitalContributions: formatScaledBigIntToDecimal(
        get("founder_capital_contributions"),
        2,
      ),
      founderLoansPayable: formatScaledBigIntToDecimal(founderLoansPayable, 2),
      reimbursementPayable: formatScaledBigIntToDecimal(
        reimbursementPayable,
        2,
      ),
      salaryPayable: formatScaledBigIntToDecimal(salaryPayable, 2),
      totalPayable: formatScaledBigIntToDecimal(totalPayable, 2),
      advancesReceivable: formatScaledBigIntToDecimal(advancesReceivable, 2),
      withdrawals: formatScaledBigIntToDecimal(
        get("founder_withdrawals"),
        2,
      ),
      profitDistributions: formatScaledBigIntToDecimal(
        get("founder_distributions"),
        2,
      ),
    };
  });
  return {
    businessId,
    currency: "ETB",
    founders,
    totalFounderPayable: formatScaledBigIntToDecimal(
      founders.reduce(
        (total, founder) =>
          total + parseDecimalToScaledBigInt(founder.totalPayable, 2),
        0n,
      ),
      2,
    ),
    totalFounderReceivable: formatScaledBigIntToDecimal(
      founders.reduce(
        (total, founder) =>
          total + parseDecimalToScaledBigInt(founder.advancesReceivable, 2),
        0n,
      ),
      2,
    ),
  };
}
