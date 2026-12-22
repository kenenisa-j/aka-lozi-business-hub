import { randomUUID } from "node:crypto";
import { and, desc, eq, inArray } from "drizzle-orm";
import { db } from "@/db";
import {
  businessMembers,
  businesses,
  chartOfAccounts,
  expenseCategories,
  expenses,
  financialAccounts,
  journalEntries,
  journalEntryLines,
  journalEntryReversals,
} from "@/db/schema";
import {
  requireBusinessPermission,
  requireBusinessRole,
  writeAuditLog,
  type AuthenticatedContext,
} from "@/lib/auth/authorization";
import { hashCanonicalRequest } from "@/lib/finance/payment-integrity";
import {
  calculateJournalTotals,
  normalizeJournalLines,
  reverseJournalLines,
  type JournalLineInput,
  type NormalizedJournalLine,
} from "@/lib/finance/ledger-rules";
import { financialAccountSystemKey } from "@/lib/finance/chart-of-accounts";

type Transaction = Parameters<Parameters<typeof db.transaction>[0]>[0];
const UUID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export interface PostJournalEntryInput {
  businessId: string;
  entryDate: string;
  description: string;
  lines: readonly JournalLineInput[];
  idempotencyKey: string;
  sourceEvent?: { type: string; id: string } | null;
}

export interface ReverseJournalEntryInput {
  businessId: string;
  journalEntryId: string;
  reason: string;
  idempotencyKey: string;
  allowSystemSource?: boolean;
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

function normalizeIdempotencyKey(value: string): string {
  const key = value.trim();
  if (!key || key.length > 200) {
    throw new Error("Conflict: idempotency key must be 1 to 200 characters");
  }
  return key;
}

function normalizeDescription(value: string): string {
  const description = value.trim();
  if (!description || description.length > 4000) {
    throw new Error("Conflict: journal description must be 1 to 4000 characters");
  }
  return description;
}

function validateEntryDate(value: string): string {
  const date = new Date(`${value}T00:00:00.000Z`);
  if (
    !/^\d{4}-\d{2}-\d{2}$/.test(value) ||
    Number.isNaN(date.getTime()) ||
    date.toISOString().slice(0, 10) !== value
  ) {
    throw new Error("Conflict: journal entry date must be a valid YYYY-MM-DD date");
  }
  return value;
}

async function lockBusinessAndRequirePartner(
  tx: Transaction,
  actor: AuthenticatedContext,
  businessId: string,
  trustedSystemPosting = false,
) {
  const [business] = await tx
    .select({ id: businesses.id })
    .from(businesses)
    .where(eq(businesses.id, businessId))
    .for("update");
  if (!business) {
    throw new Error("Not found: business not found");
  }
  // Only server-side sales code passes trustedSystemPosting (the caller has already
  // checked the member); it is never reachable from request input.
  if (!trustedSystemPosting) {
    await requireBusinessRole(actor, businessId, ["partner"], tx);
  }
}

async function getEntryWithLines(
  tx: Transaction,
  entry: typeof journalEntries.$inferSelect,
) {
  const lines = await tx
    .select()
    .from(journalEntryLines)
    .where(
      and(
        eq(journalEntryLines.businessId, entry.businessId),
        eq(journalEntryLines.journalEntryId, entry.id),
      ),
    )
    .orderBy(journalEntryLines.lineNumber);
  return {
    entry: withoutIdempotencyDetails(entry),
    lines,
  };
}

async function findExistingEntry(
  tx: Transaction,
  businessId: string,
  idempotencyKey: string,
  actor: AuthenticatedContext,
  requestHash: string,
) {
  const [existing] = await tx
    .select()
    .from(journalEntries)
    .where(
      and(
        eq(journalEntries.businessId, businessId),
        eq(journalEntries.idempotencyKey, idempotencyKey),
      ),
    )
    .limit(1);
  if (!existing) {
    return null;
  }
  if (
    existing.createdByUserId !== actor.userId ||
    existing.requestHash !== requestHash ||
    existing.status !== "posted"
  ) {
    throw new Error(
      "Conflict: idempotency key was reused by another actor or with different journal data",
    );
  }
  return {
    ...(await getEntryWithLines(tx, existing)),
    idempotent: true,
  };
}

async function validateLineReferences(
  tx: Transaction,
  businessId: string,
  lines: readonly NormalizedJournalLine[],
) {
  const accountIds = [...new Set(lines.map((line) => line.accountId))];
  const accounts = await tx
    .select()
    .from(chartOfAccounts)
    .where(
      and(
        eq(chartOfAccounts.businessId, businessId),
        inArray(chartOfAccounts.id, accountIds),
      ),
    )
    .for("update");
  const accountById = new Map(accounts.map((account) => [account.id, account]));
  if (accountById.size !== accountIds.length) {
    throw new Error("Conflict: every ledger account must belong to this business");
  }
  if (accounts.some((account) => !account.isActive)) {
    throw new Error("Conflict: inactive ledger accounts cannot be posted");
  }

  for (const line of lines) {
    const account = accountById.get(line.accountId);
    if (!account) {
      throw new Error("Conflict: ledger account not found");
    }
    if (line.financialAccountId) {
      const [financialAccount] = await tx
        .select()
        .from(financialAccounts)
        .where(
          and(
            eq(financialAccounts.id, line.financialAccountId),
            eq(financialAccounts.businessId, businessId),
          ),
        )
        .for("update");
      if (
        !financialAccount ||
        financialAccount.ledgerAccountId !== account.id
      ) {
        throw new Error(
          "Conflict: financial account must belong to this business and map to the journal line account",
        );
      }
      if (!financialAccount.isActive) {
        throw new Error("Conflict: inactive financial accounts cannot be posted");
      }
    }
    if (line.expenseCategoryId) {
      const [category] = await tx
        .select()
        .from(expenseCategories)
        .where(
          and(
            eq(expenseCategories.id, line.expenseCategoryId),
            eq(expenseCategories.businessId, businessId),
          ),
        )
        .for("update");
      if (!category || category.ledgerAccountId !== account.id) {
        throw new Error(
          "Conflict: expense category must belong to this business and map to the journal line account",
        );
      }
    }
    if (line.sourceExpenseId) {
      const [expense] = await tx
        .select({ id: expenses.id })
        .from(expenses)
        .where(
          and(
            eq(expenses.id, line.sourceExpenseId),
            eq(expenses.businessId, businessId),
          ),
        )
        .for("update");
      if (!expense) {
        throw new Error(
          "Conflict: journal expense reference must belong to this business",
        );
      }
    }
    if (line.founderUserId) {
      const [founder] = await tx
        .select({
          role: businessMembers.role,
          ownershipShares: businessMembers.ownershipShares,
        })
        .from(businessMembers)
        .where(
          and(
            eq(businessMembers.businessId, businessId),
            eq(businessMembers.userId, line.founderUserId),
          ),
        )
        .limit(1);
      const currentFounder =
        founder?.role === "partner" && founder.ownershipShares === 1;
      if (!founder) {
        throw new Error(
          "Conflict: founder subledger dimensions require a member of this business",
        );
      }
      if (account.accountType !== "liability" && account.accountType !== "equity") {
        throw new Error(
          "Conflict: founder dimensions are only valid on liability or equity accounts",
        );
      }
      if (!currentFounder) {
        const [historicalFounderLine] = await tx
          .select({ id: journalEntryLines.id })
          .from(journalEntryLines)
          .innerJoin(
            journalEntries,
            eq(journalEntryLines.journalEntryId, journalEntries.id),
          )
          .where(
            and(
              eq(journalEntryLines.businessId, businessId),
              eq(journalEntryLines.founderUserId, line.founderUserId),
              eq(journalEntries.status, "posted"),
            ),
          )
          .limit(1);
        if (!historicalFounderLine) {
          throw new Error(
            "Conflict: a new founder subledger requires a one-share partner; former founders may only use an established subledger",
          );
        }
      }
    }
  }
}

async function insertLines(
  tx: Transaction,
  businessId: string,
  journalEntryId: string,
  lines: readonly NormalizedJournalLine[],
) {
  await tx.insert(journalEntryLines).values(
    lines.map((line, index) => ({
      businessId,
      journalEntryId,
      lineNumber: index + 1,
      accountId: line.accountId,
      description: line.description,
      debitAmount: line.debitAmount,
      creditAmount: line.creditAmount,
      founderUserId: line.founderUserId,
      financialAccountId: line.financialAccountId,
      expenseCategoryId: line.expenseCategoryId,
      sourceExpenseId: line.sourceExpenseId,
    })),
  );
}

export async function listChartOfAccounts(
  actor: AuthenticatedContext,
  businessId: string,
) {
  await requireBusinessPermission(actor, businessId, "finance.view");
  return db
    .select()
    .from(chartOfAccounts)
    .where(eq(chartOfAccounts.businessId, businessId))
    .orderBy(chartOfAccounts.accountCode);
}

export async function createChartOfAccount(
  actor: AuthenticatedContext,
  input: {
    businessId: string;
    accountCode: string;
    name: string;
    accountType: "asset" | "liability" | "equity" | "income" | "expense";
    parentAccountId: string | null;
  },
) {
  const accountCode = input.accountCode.trim();
  const name = input.name.trim();
  if (!/^[A-Za-z0-9._-]{1,32}$/.test(accountCode)) {
    throw new Error("Conflict: account code must be 1 to 32 simple characters");
  }
  if (!name || name.length > 200) {
    throw new Error("Conflict: account name must be 1 to 200 characters");
  }

  return db.transaction(async (tx) => {
    await lockBusinessAndRequirePartner(tx, actor, input.businessId);

    if (input.parentAccountId) {
      const [parent] = await tx
        .select({ id: chartOfAccounts.id })
        .from(chartOfAccounts)
        .where(
          and(
            eq(chartOfAccounts.id, input.parentAccountId),
            eq(chartOfAccounts.businessId, input.businessId),
            eq(chartOfAccounts.isActive, true),
          ),
        )
        .for("update");
      if (!parent) {
        throw new Error("Conflict: parent account must be active in this business");
      }
    }

    const [account] = await tx
      .insert(chartOfAccounts)
      .values({
        businessId: input.businessId,
        accountCode,
        name,
        accountType: input.accountType,
        parentAccountId: input.parentAccountId,
        systemKey: null,
        isSystemAccount: false,
      })
      .onConflictDoNothing({
        target: [chartOfAccounts.businessId, chartOfAccounts.accountCode],
      })
      .returning();
    if (!account) {
      throw new Error("Conflict: account code already exists in this business");
    }

    await writeAuditLog(
      actor,
      {
        businessId: input.businessId,
        action: "accounting.chart_account_created",
        entityType: "chart_of_account",
        entityId: account.id,
        newValues: {
          accountCode: account.accountCode,
          name: account.name,
          accountType: account.accountType,
          parentAccountId: account.parentAccountId,
        },
      },
      tx,
    );
    return account;
  });
}

export async function updateChartOfAccount(
  actor: AuthenticatedContext,
  input: {
    businessId: string;
    accountId: string;
    name?: string;
    isActive?: boolean;
  },
) {
  const name = input.name?.trim();
  if (input.name !== undefined && (!name || name.length > 200)) {
    throw new Error("Conflict: account name must be 1 to 200 characters");
  }
  if (name === undefined && input.isActive === undefined) {
    throw new Error("Conflict: provide an account name or active state to update");
  }

  return db.transaction(async (tx) => {
    await lockBusinessAndRequirePartner(tx, actor, input.businessId);
    const [existing] = await tx
      .select()
      .from(chartOfAccounts)
      .where(
        and(
          eq(chartOfAccounts.id, input.accountId),
          eq(chartOfAccounts.businessId, input.businessId),
        ),
      )
      .for("update");
    if (!existing) {
      throw new Error("Not found: chart account not found");
    }

    const [updated] = await tx
      .update(chartOfAccounts)
      .set({
        ...(name !== undefined ? { name } : {}),
        ...(input.isActive !== undefined ? { isActive: input.isActive } : {}),
        updatedAt: new Date(),
      })
      .where(
        and(
          eq(chartOfAccounts.id, existing.id),
          eq(chartOfAccounts.businessId, input.businessId),
        ),
      )
      .returning();

    await writeAuditLog(
      actor,
      {
        businessId: input.businessId,
        action: "accounting.chart_account_updated",
        entityType: "chart_of_account",
        entityId: existing.id,
        oldValues: { name: existing.name, isActive: existing.isActive },
        newValues: { name: updated.name, isActive: updated.isActive },
      },
      tx,
    );
    return updated;
  });
}

export async function setLedgerAccountMapping(
  actor: AuthenticatedContext,
  input: {
    businessId: string;
    sourceType: "financial_account" | "expense_category";
    sourceId: string;
    ledgerAccountId: string;
  },
) {
  return db.transaction(async (tx) => {
    await lockBusinessAndRequirePartner(tx, actor, input.businessId);
    const [account] = await tx
      .select()
      .from(chartOfAccounts)
      .where(
        and(
          eq(chartOfAccounts.id, input.ledgerAccountId),
          eq(chartOfAccounts.businessId, input.businessId),
          eq(chartOfAccounts.isActive, true),
        ),
      )
      .for("update");
    if (!account) {
      throw new Error("Not found: active ledger account not found");
    }

    if (input.sourceType === "financial_account") {
      if (account.accountType !== "asset") {
        throw new Error("Conflict: financial accounts must map to asset accounts");
      }
      const [source] = await tx
        .select()
        .from(financialAccounts)
        .where(
          and(
            eq(financialAccounts.id, input.sourceId),
            eq(financialAccounts.businessId, input.businessId),
          ),
        )
        .for("update");
      if (!source) {
        throw new Error("Not found: financial account not found");
      }
      await tx
        .update(financialAccounts)
        .set({ ledgerAccountId: account.id, updatedAt: new Date() })
        .where(
          and(
            eq(financialAccounts.id, source.id),
            eq(financialAccounts.businessId, input.businessId),
          ),
        );
      await writeAuditLog(
        actor,
        {
          businessId: input.businessId,
          action: "accounting.financial_account_mapped",
          entityType: "financial_account",
          entityId: source.id,
          oldValues: { ledgerAccountId: source.ledgerAccountId },
          newValues: { ledgerAccountId: account.id },
        },
        tx,
      );
      return { sourceId: source.id, ledgerAccountId: account.id };
    }

    if (account.accountType !== "expense") {
      throw new Error("Conflict: expense categories must map to expense accounts");
    }
    const [source] = await tx
      .select()
      .from(expenseCategories)
      .where(
        and(
          eq(expenseCategories.id, input.sourceId),
          eq(expenseCategories.businessId, input.businessId),
        ),
      )
      .for("update");
    if (!source) {
      throw new Error("Not found: expense category not found");
    }
    await tx
      .update(expenseCategories)
      .set({ ledgerAccountId: account.id, updatedAt: new Date() })
      .where(
        and(
          eq(expenseCategories.id, source.id),
          eq(expenseCategories.businessId, input.businessId),
        ),
      );
    await writeAuditLog(
      actor,
      {
        businessId: input.businessId,
        action: "accounting.expense_category_mapped",
        entityType: "expense_category",
        entityId: source.id,
        oldValues: { ledgerAccountId: source.ledgerAccountId },
        newValues: { ledgerAccountId: account.id },
      },
      tx,
    );
    return { sourceId: source.id, ledgerAccountId: account.id };
  });
}

export async function listLedgerMappings(
  actor: AuthenticatedContext,
  businessId: string,
) {
  await requireBusinessPermission(actor, businessId, "finance.view");
  const [financial, categories] = await Promise.all([
    db
      .select({
        id: financialAccounts.id,
        name: financialAccounts.name,
        accountType: financialAccounts.accountType,
        ledgerAccountId: financialAccounts.ledgerAccountId,
      })
      .from(financialAccounts)
      .where(eq(financialAccounts.businessId, businessId)),
    db
      .select({
        id: expenseCategories.id,
        name: expenseCategories.name,
        ledgerAccountId: expenseCategories.ledgerAccountId,
      })
      .from(expenseCategories)
      .where(eq(expenseCategories.businessId, businessId)),
  ]);
  return {
    financialAccounts: financial.map((row) => ({
      ...row,
      defaultSystemKey: financialAccountSystemKey(row.accountType),
    })),
    expenseCategories: categories,
  };
}

export async function postJournalEntryInTransaction(
  tx: Transaction,
  actor: AuthenticatedContext,
  input: PostJournalEntryInput,
  options: { trustedSystemPosting?: boolean } = {},
) {
  const idempotencyKey = normalizeIdempotencyKey(input.idempotencyKey);
  const description = normalizeDescription(input.description);
  const entryDate = validateEntryDate(input.entryDate);
  const lines = normalizeJournalLines(input.lines);
  const totals = calculateJournalTotals(lines);
  const sourceType = input.sourceEvent?.type.trim() || "manual";
  const sourceId = input.sourceEvent?.id ?? null;
  if (
    sourceType.length > 100 ||
    (sourceType === "manual" && sourceId !== null) ||
    (sourceType !== "manual" &&
      (sourceId === null || !UUID_PATTERN.test(sourceId)))
  ) {
    throw new Error("Conflict: journal source event type and ID are invalid");
  }
  const requestHash = hashCanonicalRequest({
    operation: "journal_entry.post",
    businessId: input.businessId,
    actorUserId: actor.userId,
    idempotencyKey,
    entryDate,
    description,
    sourceType,
    sourceId,
    lines: JSON.stringify(lines),
  });

  await lockBusinessAndRequirePartner(
    tx,
    actor,
    input.businessId,
    options.trustedSystemPosting === true,
  );
  const existing = await findExistingEntry(
    tx,
    input.businessId,
    idempotencyKey,
    actor,
    requestHash,
  );
  if (existing) {
    return existing;
  }
  if (sourceId) {
    const [existingSource] = await tx
      .select({ id: journalEntries.id })
      .from(journalEntries)
      .where(
        and(
          eq(journalEntries.businessId, input.businessId),
          eq(journalEntries.sourceType, sourceType),
          eq(journalEntries.sourceId, sourceId),
        ),
      )
      .limit(1);
    if (existingSource) {
      throw new Error(
        "Conflict: this business event already has a journal entry",
      );
    }
  }

  const isCompensatingEntry = sourceType.endsWith("_reversal");
  if (!isCompensatingEntry) {
    await validateLineReferences(tx, input.businessId, lines);
  }

  const [entry] = await tx
    .insert(journalEntries)
    .values({
      businessId: input.businessId,
      entryDate,
      description,
      currency: "ETB",
      status: "draft",
      sourceType,
      sourceId,
      idempotencyKey,
      requestHash,
      createdByUserId: actor.userId,
    })
    .returning();

  await insertLines(tx, input.businessId, entry.id, lines);
  const [postedEntry] = await tx
    .update(journalEntries)
    .set({
      status: "posted",
      postedByUserId: actor.userId,
      postedAt: new Date(),
    })
    .where(
      and(
        eq(journalEntries.id, entry.id),
        eq(journalEntries.businessId, input.businessId),
        eq(journalEntries.status, "draft"),
      ),
    )
    .returning();
  if (!postedEntry) {
    throw new Error("Conflict: journal entry could not be posted");
  }

  await writeAuditLog(
    actor,
    {
      businessId: input.businessId,
      action: "accounting.journal_entry_posted",
      entityType: "journal_entry",
      entityId: postedEntry.id,
      newValues: {
        status: postedEntry.status,
        entryDate: postedEntry.entryDate,
        description: postedEntry.description,
        currency: postedEntry.currency,
        debitTotal: totals.debitTotal,
        creditTotal: totals.creditTotal,
        lineCount: lines.length,
        sourceType,
        sourceId,
        lines: lines.map((line) => ({
          accountId: line.accountId,
          debitAmount: line.debitAmount,
          creditAmount: line.creditAmount,
          founderUserId: line.founderUserId,
          financialAccountId: line.financialAccountId,
          expenseCategoryId: line.expenseCategoryId,
          sourceExpenseId: line.sourceExpenseId,
        })),
      },
      metadata: { requestHash },
    },
    tx,
  );

  return {
    ...(await getEntryWithLines(tx, postedEntry)),
    idempotent: false,
  };
}

export async function postJournalEntry(
  actor: AuthenticatedContext,
  input: PostJournalEntryInput,
) {
  return db.transaction((tx) =>
    postJournalEntryInTransaction(tx, actor, input),
  );
}

function todayInAddisAbaba(): string {
  const parts = new Intl.DateTimeFormat("en", {
    timeZone: "Africa/Addis_Ababa",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(new Date());
  const values = Object.fromEntries(parts.map((part) => [part.type, part.value]));
  return `${values.year}-${values.month}-${values.day}`;
}

async function findExistingReversal(
  tx: Transaction,
  businessId: string,
  idempotencyKey: string,
  actor: AuthenticatedContext,
  requestHash: string,
) {
  const [existing] = await tx
    .select()
    .from(journalEntryReversals)
    .where(
      and(
        eq(journalEntryReversals.businessId, businessId),
        eq(journalEntryReversals.idempotencyKey, idempotencyKey),
      ),
    )
    .limit(1);
  if (!existing) {
    return null;
  }
  if (
    existing.reversedByUserId !== actor.userId ||
    existing.requestHash !== requestHash
  ) {
    throw new Error(
      "Conflict: reversal idempotency key was reused by another actor or with different data",
    );
  }
  const [entry] = await tx
    .select()
    .from(journalEntries)
    .where(
      and(
        eq(journalEntries.id, existing.reversalEntryId),
        eq(journalEntries.businessId, businessId),
      ),
    )
    .limit(1);
  if (!entry || entry.status !== "posted") {
    throw new Error("Conflict: stored journal reversal is incomplete");
  }
  return {
    reversal: withoutIdempotencyDetails(existing),
    ...(await getEntryWithLines(tx, entry)),
    idempotent: true,
  };
}

export async function reverseJournalEntryInTransaction(
  tx: Transaction,
  actor: AuthenticatedContext,
  input: ReverseJournalEntryInput,
) {
  const idempotencyKey = normalizeIdempotencyKey(input.idempotencyKey);
  const reason = input.reason.trim();
  if (!reason || reason.length > 4000) {
    throw new Error("Conflict: reversal reason must be 1 to 4000 characters");
  }
  const requestHash = hashCanonicalRequest({
    operation: "journal_entry.reverse",
    businessId: input.businessId,
    actorUserId: actor.userId,
    journalEntryId: input.journalEntryId,
    idempotencyKey,
    reason,
  });

  await lockBusinessAndRequirePartner(tx, actor, input.businessId);
  const existing = await findExistingReversal(
    tx,
    input.businessId,
    idempotencyKey,
    actor,
    requestHash,
  );
  if (existing) {
    return existing;
  }

  const [original] = await tx
    .select()
    .from(journalEntries)
    .where(
      and(
        eq(journalEntries.id, input.journalEntryId),
        eq(journalEntries.businessId, input.businessId),
      ),
    )
    .for("update");
  if (!original) {
    throw new Error("Not found: journal entry not found");
  }
  if (original.status !== "posted") {
    throw new Error("Conflict: only posted journal entries can be reversed");
  }
  if (original.sourceType !== "manual" && !input.allowSystemSource) {
    throw new Error(
      "Conflict: event-generated journal entries must be reversed through their source workflow",
    );
  }
  const [priorReversal] = await tx
    .select({ id: journalEntryReversals.id })
    .from(journalEntryReversals)
    .where(
      and(
        eq(journalEntryReversals.businessId, input.businessId),
        eq(journalEntryReversals.originalEntryId, original.id),
      ),
    )
    .limit(1);
  if (priorReversal) {
    throw new Error("Conflict: journal entry has already been reversed");
  }

  const originalLines = await tx
    .select()
    .from(journalEntryLines)
    .where(
      and(
        eq(journalEntryLines.businessId, input.businessId),
        eq(journalEntryLines.journalEntryId, original.id),
      ),
    )
    .orderBy(journalEntryLines.lineNumber);
  const reversedLines = reverseJournalLines(originalLines);
  const totals = calculateJournalTotals(reversedLines);
  const reversalId = randomUUID();
  const reversalEntryId = randomUUID();
  const [reversalEntry] = await tx
    .insert(journalEntries)
    .values({
      id: reversalEntryId,
      businessId: input.businessId,
      entryDate: todayInAddisAbaba(),
      description: `Reversal: ${original.description}`.slice(0, 4000),
      currency: original.currency,
      status: "draft",
      sourceType: "journal_entry_reversal",
      sourceId: reversalId,
      idempotencyKey: `reversal:${reversalId}`,
      requestHash,
      createdByUserId: actor.userId,
    })
    .returning();

  await insertLines(tx, input.businessId, reversalEntry.id, reversedLines);
  const [postedReversalEntry] = await tx
    .update(journalEntries)
    .set({
      status: "posted",
      postedByUserId: actor.userId,
      postedAt: new Date(),
    })
    .where(
      and(
        eq(journalEntries.id, reversalEntry.id),
        eq(journalEntries.businessId, input.businessId),
        eq(journalEntries.status, "draft"),
      ),
    )
    .returning();
  if (!postedReversalEntry) {
    throw new Error("Conflict: compensating journal entry could not be posted");
  }

  const [reversal] = await tx
    .insert(journalEntryReversals)
    .values({
      id: reversalId,
      businessId: input.businessId,
      originalEntryId: original.id,
      reversalEntryId: postedReversalEntry.id,
      reason,
      idempotencyKey,
      requestHash,
      reversedByUserId: actor.userId,
    })
    .returning();

  await writeAuditLog(
    actor,
    {
      businessId: input.businessId,
      action: "accounting.journal_entry_reversed",
      entityType: "journal_entry_reversal",
      entityId: reversal.id,
      oldValues: { originalEntryId: original.id },
      newValues: {
        reversalEntryId: postedReversalEntry.id,
        reason,
        debitTotal: totals.debitTotal,
        creditTotal: totals.creditTotal,
      },
      metadata: { requestHash },
    },
    tx,
  );

  return {
    reversal: withoutIdempotencyDetails(reversal),
    ...(await getEntryWithLines(tx, postedReversalEntry)),
    idempotent: false,
  };
}

export async function reverseJournalEntry(
  actor: AuthenticatedContext,
  input: ReverseJournalEntryInput,
) {
  return db.transaction((tx) =>
    reverseJournalEntryInTransaction(tx, actor, input),
  );
}

export async function listJournalEntries(
  actor: AuthenticatedContext,
  businessId: string,
) {
  await requireBusinessPermission(actor, businessId, "finance.view");
  const entries = await db
    .select()
    .from(journalEntries)
    .where(eq(journalEntries.businessId, businessId))
    .orderBy(desc(journalEntries.entryDate), desc(journalEntries.createdAt))
    .limit(100);
  if (entries.length === 0) {
    return [];
  }
  const lines = await db
    .select()
    .from(journalEntryLines)
    .where(
      and(
        eq(journalEntryLines.businessId, businessId),
        inArray(
          journalEntryLines.journalEntryId,
          entries.map((entry) => entry.id),
        ),
      ),
    )
    .orderBy(journalEntryLines.lineNumber);
  return entries.map((entry) => ({
    ...withoutIdempotencyDetails(entry),
    lines: lines.filter((line) => line.journalEntryId === entry.id),
  }));
}
