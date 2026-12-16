import { and, desc, eq, inArray, ne } from "drizzle-orm";
import { db } from "@/db";
import type { AuthenticatedContext } from "@/lib/auth/authorization";
import {
  chartOfAccounts,
  expenseAllocations,
  expenseApprovalRounds,
  expenseCategories,
  expensePayments,
  expensePaymentReversals,
  expenses,
  financialAccounts,
  journalEntries,
  journalEntryLines,
  journalEntryReversals,
} from "@/db/schema";
import {
  classifyPersonalPayment,
  type ExpenseFundingTreatment,
} from "@/lib/finance/expense-accounting-rules";
import { sumMonetaryAmounts } from "@/lib/finance/money";
import {
  formatScaledBigIntToDecimal,
  parseDecimalToScaledBigInt,
} from "@/lib/finance/money";
import {
  postJournalEntryInTransaction,
  reverseJournalEntryInTransaction,
  type PostJournalEntryInput,
} from "@/lib/finance/ledger";
import { reverseJournalLinesByAmount } from "@/lib/finance/ledger-rules";

type Transaction = Parameters<Parameters<typeof db.transaction>[0]>[0];
type ExpenseRecord = typeof expenses.$inferSelect;
type PaymentRecord = typeof expensePayments.$inferSelect;

async function getSystemAccount(
  tx: Transaction,
  businessId: string,
  systemKey: string,
  accountType: "asset" | "liability" | "equity" | "income" | "expense",
) {
  const [account] = await tx
    .select()
    .from(chartOfAccounts)
    .where(
      and(
        eq(chartOfAccounts.businessId, businessId),
        eq(chartOfAccounts.systemKey, systemKey),
      ),
    )
    .limit(1);
  if (!account || !account.isActive || account.accountType !== accountType) {
    throw new Error(
      `Conflict: active ${accountType} system account "${systemKey}" is required`,
    );
  }
  return account;
}

function currentDateInAddisAbaba(): string {
  const parts = new Intl.DateTimeFormat("en", {
    timeZone: "Africa/Addis_Ababa",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(new Date());
  const values = Object.fromEntries(parts.map((part) => [part.type, part.value]));
  return `${values.year}-${values.month}-${values.day}`;
}

async function findApprovalEntry(
  tx: Transaction,
  businessId: string,
  expenseId: string,
  revisionNumber: number,
) {
  const [round] = await tx
    .select()
    .from(expenseApprovalRounds)
    .where(
      and(
        eq(expenseApprovalRounds.businessId, businessId),
        eq(expenseApprovalRounds.expenseId, expenseId),
        eq(expenseApprovalRounds.revisionNumber, revisionNumber),
        eq(expenseApprovalRounds.status, "approved"),
      ),
    )
    .limit(1);
  if (!round || !round.fundingTreatment) {
    throw new Error(
      "Conflict: approved expense revision has no verified funding treatment",
    );
  }
  const [entry] = await tx
    .select()
    .from(journalEntries)
    .where(
      and(
        eq(journalEntries.businessId, businessId),
        eq(journalEntries.sourceType, "expense_recognition"),
        eq(journalEntries.sourceId, round.id),
        eq(journalEntries.status, "posted"),
      ),
    )
    .limit(1);
  if (!entry) {
    throw new Error(
      "Conflict: this expense revision has no ledger recognition entry; historical funding must be reconciled explicitly",
    );
  }
  return { round, entry };
}

export async function recognizeApprovedExpenseInTransaction(
  tx: Transaction,
  actor: AuthenticatedContext,
  expense: ExpenseRecord,
  approvalRoundId: string,
) {
  if (!expense.fundingTreatment) {
    throw new Error(
      "Conflict: an explicit funding treatment is required before approval",
    );
  }

  const [category] = await tx
    .select()
    .from(expenseCategories)
    .where(
      and(
        eq(expenseCategories.id, expense.categoryId),
        eq(expenseCategories.businessId, expense.businessId),
      ),
    )
    .for("update");
  if (!category || !category.isActive || !category.ledgerAccountId) {
    throw new Error(
      "Conflict: the expense category must map to an active ledger expense account before approval",
    );
  }

  const previousRounds = await tx
    .select()
    .from(expenseApprovalRounds)
    .where(
      and(
        eq(expenseApprovalRounds.businessId, expense.businessId),
        eq(expenseApprovalRounds.expenseId, expense.id),
        eq(expenseApprovalRounds.status, "approved"),
      ),
    )
    .orderBy(desc(expenseApprovalRounds.revisionNumber));
  const previousRound = previousRounds.find(
    (round) => round.revisionNumber < expense.revisionNumber,
  );
  if (previousRound) {
    const [previousEntry] = await tx
      .select()
      .from(journalEntries)
      .where(
        and(
          eq(journalEntries.businessId, expense.businessId),
          eq(journalEntries.sourceType, "expense_recognition"),
          eq(journalEntries.sourceId, previousRound.id),
          eq(journalEntries.status, "posted"),
        ),
      )
      .limit(1);
    if (previousEntry) {
      const [alreadyReversed] = await tx
        .select({ id: journalEntryReversals.id })
        .from(journalEntryReversals)
        .where(
          and(
            eq(journalEntryReversals.businessId, expense.businessId),
            eq(journalEntryReversals.originalEntryId, previousEntry.id),
          ),
        )
        .limit(1);
      if (!alreadyReversed) {
        await reverseJournalEntryInTransaction(tx, actor, {
          businessId: expense.businessId,
          journalEntryId: previousEntry.id,
          reason: `Superseded by approved expense revision ${expense.revisionNumber}`,
          idempotencyKey: `expense-revision:${previousRound.id}`,
          allowSystemSource: true,
        });
      }
    }
  }

  const [clearing] = await tx
    .select()
    .from(chartOfAccounts)
    .where(
      and(
        eq(chartOfAccounts.businessId, expense.businessId),
        eq(chartOfAccounts.systemKey, "expense_clearing"),
      ),
    )
    .limit(1);
  if (!clearing || !clearing.isActive || clearing.accountType !== "liability") {
    throw new Error(
      "Conflict: active liability system account \"expense_clearing\" is required",
    );
  }

  const input: PostJournalEntryInput = {
    businessId: expense.businessId,
    entryDate: expense.expenseDate,
    description: `Expense recognition ${expense.referenceNumber}: ${expense.description}`,
    idempotencyKey: `expense-recognition:${approvalRoundId}`,
    sourceEvent: { type: "expense_recognition", id: approvalRoundId },
    lines: [
      {
        accountId: category.ledgerAccountId,
        description: expense.description,
        debitAmount: expense.amount,
        creditAmount: "0.00",
        expenseCategoryId: category.id,
        sourceExpenseId: expense.id,
      },
      {
        accountId: clearing.id,
        description: "Approved expense clearing",
        debitAmount: "0.00",
        creditAmount: expense.amount,
        sourceExpenseId: expense.id,
      },
    ],
  };
  return postJournalEntryInTransaction(tx, actor, input);
}

async function loadPriorPersonalPaid(
  tx: Transaction,
  payment: PaymentRecord,
  founderUserId: string,
) {
  const payments = await tx
    .select({
      id: expensePayments.id,
      amount: expensePayments.amount,
    })
    .from(expensePayments)
    .where(
      and(
        eq(expensePayments.businessId, payment.businessId),
        eq(expensePayments.expenseId, payment.expenseId),
        eq(expensePayments.paidByUserId, founderUserId),
        eq(expensePayments.paymentSource, "personal_funds"),
      ),
    );
  const priorPayments = payments.filter((row) => row.id !== payment.id);
  if (priorPayments.length === 0) {
    return "0.00";
  }
  const reversals = await tx
    .select({
      paymentId: expensePaymentReversals.paymentId,
      amount: expensePaymentReversals.amount,
    })
    .from(expensePaymentReversals)
    .where(
      and(
        eq(expensePaymentReversals.businessId, payment.businessId),
        eq(expensePaymentReversals.expenseId, payment.expenseId),
      ),
    );
  const net = priorPayments.reduce((total, prior) => {
    const reversed = reversals
      .filter((reversal) => reversal.paymentId === prior.id)
      .reduce(
        (sum, reversal) =>
          sum + parseDecimalToScaledBigInt(reversal.amount, 2),
        0n,
      );
    const netAmount = parseDecimalToScaledBigInt(prior.amount, 2) - reversed;
    if (netAmount < 0n) {
      throw new Error("Conflict: payment reversals exceed a founder payment");
    }
    return total + netAmount;
  }, 0n);
  return formatScaledBigIntToDecimal(net, 2);
}

export async function postExpensePaymentInTransaction(
  tx: Transaction,
  actor: AuthenticatedContext,
  expense: ExpenseRecord,
  payment: PaymentRecord,
) {
  const { round } = await findApprovalEntry(
    tx,
    expense.businessId,
    expense.id,
    expense.revisionNumber,
  );
  if (round.fundingTreatment !== expense.fundingTreatment) {
    throw new Error("Conflict: approved funding treatment does not match the expense");
  }
  const clearing = await getSystemAccount(
    tx,
    expense.businessId,
    "expense_clearing",
    "liability",
  );

  const lines: PostJournalEntryInput["lines"][number][] = [];
  if (payment.paymentSource === "company_account") {
    if (expense.fundingTreatment !== "company_funds") {
      throw new Error(
        "Conflict: this approved expense does not authorize company-account funding",
      );
    }
    if (!payment.financialAccountId) {
      throw new Error("Conflict: company payments require a financial account");
    }
    const [financialAccount] = await tx
      .select()
      .from(financialAccounts)
      .where(
        and(
          eq(financialAccounts.id, payment.financialAccountId),
          eq(financialAccounts.businessId, expense.businessId),
        ),
      )
      .for("update");
    if (
      !financialAccount ||
      !financialAccount.isActive ||
      !financialAccount.ledgerAccountId
    ) {
      throw new Error(
        "Conflict: company payment account must be active and mapped to the ledger",
      );
    }
    lines.push(
      {
        accountId: clearing.id,
        description: "Company payment applied to approved expense",
        debitAmount: payment.amount,
        creditAmount: "0.00",
        sourceExpenseId: expense.id,
      },
      {
        accountId: financialAccount.ledgerAccountId,
        description: financialAccount.name,
        debitAmount: "0.00",
        creditAmount: payment.amount,
        financialAccountId: financialAccount.id,
        sourceExpenseId: expense.id,
      },
    );
  } else {
    if (expense.fundingTreatment === "company_funds") {
      throw new Error(
        "Conflict: this approved expense does not authorize personal funding",
      );
    }
    const [allocation] = await tx
      .select()
      .from(expenseAllocations)
      .where(
        and(
          eq(expenseAllocations.businessId, expense.businessId),
          eq(expenseAllocations.expenseId, expense.id),
          eq(
            expenseAllocations.expenseRevisionNumber,
            expense.revisionNumber,
          ),
          eq(expenseAllocations.founderUserId, payment.paidByUserId),
        ),
      )
      .limit(1);
    if (!allocation) {
      throw new Error(
        "Conflict: personal funder has no allocation in the approved snapshot",
      );
    }
    const treatment = round.fundingTreatment;
    if (!treatment || treatment === "company_funds") {
      throw new Error(
        "Conflict: approved funding treatment does not permit personal payment",
      );
    }
    const classification = classifyPersonalPayment(
      treatment,
      payment.amount,
      allocation.allocationAmount,
      treatment === "personal_funds"
        ? await loadPriorPersonalPaid(tx, payment, payment.paidByUserId)
        : "0.00",
    );
    const [payable] =
      classification.reimbursementPayable !== "0.00"
        ? [
            await getSystemAccount(
              tx,
              expense.businessId,
              "founder_reimbursement_payable",
              "liability",
            ),
          ]
        : [null];
    const [loan] =
      classification.founderLoanPayable !== "0.00"
        ? [
            await getSystemAccount(
              tx,
              expense.businessId,
              "founder_loans_payable",
              "liability",
            ),
          ]
        : [null];
    const [capital] =
      classification.capitalContribution !== "0.00"
        ? [
            await getSystemAccount(
              tx,
              expense.businessId,
              "founder_capital_contributions",
              "equity",
            ),
          ]
        : [null];
    lines.push({
      accountId: clearing.id,
      description: "Personal payment applied to approved expense",
      debitAmount: payment.amount,
      creditAmount: "0.00",
      sourceExpenseId: expense.id,
    });
    if (capital) {
      lines.push({
        accountId: capital.id,
        description: "Founder capital contribution",
        debitAmount: "0.00",
        creditAmount: classification.capitalContribution,
        founderUserId: payment.paidByUserId,
        sourceExpenseId: expense.id,
      });
    }
    if (payable) {
      lines.push({
        accountId: payable.id,
        description: "Founder reimbursement obligation",
        debitAmount: "0.00",
        creditAmount: classification.reimbursementPayable,
        founderUserId: payment.paidByUserId,
        sourceExpenseId: expense.id,
      });
    }
    if (loan) {
      lines.push({
        accountId: loan.id,
        description: "Founder loan payable",
        debitAmount: "0.00",
        creditAmount: classification.founderLoanPayable,
        founderUserId: payment.paidByUserId,
        sourceExpenseId: expense.id,
      });
    }
  }

  return postJournalEntryInTransaction(tx, actor, {
    businessId: payment.businessId,
    entryDate: payment.paymentDate,
    description: `Expense payment ${payment.id}`,
    idempotencyKey: `expense-payment:${payment.id}`,
    sourceEvent: { type: "expense_payment", id: payment.id },
    lines,
  });
}

function toJournalLine(
  line: typeof journalEntryLines.$inferSelect,
) {
  return {
    accountId: line.accountId,
    description: line.description,
    debitAmount: line.debitAmount,
    creditAmount: line.creditAmount,
    founderUserId: line.founderUserId,
    financialAccountId: line.financialAccountId,
    expenseCategoryId: line.expenseCategoryId,
    sourceExpenseId: line.sourceExpenseId,
  };
}

export async function prepareExpensePaymentReversalLinesInTransaction(
  tx: Transaction,
  payment: PaymentRecord,
  alreadyReversedAmount: string,
  reversalAmount: string,
  excludeReversalId?: string,
) {
  const previousReversals = await tx
    .select({ id: expensePaymentReversals.id })
    .from(expensePaymentReversals)
    .where(
      excludeReversalId
        ? and(
            eq(expensePaymentReversals.businessId, payment.businessId),
            eq(expensePaymentReversals.paymentId, payment.id),
            ne(expensePaymentReversals.id, excludeReversalId),
          )
        : and(
            eq(expensePaymentReversals.businessId, payment.businessId),
            eq(expensePaymentReversals.paymentId, payment.id),
          ),
    );
  if (previousReversals.length > 0) {
    const previousEntries = await tx
      .select({ sourceId: journalEntries.sourceId })
      .from(journalEntries)
      .where(
        and(
          eq(journalEntries.businessId, payment.businessId),
          eq(journalEntries.sourceType, "expense_payment_reversal"),
          eq(journalEntries.status, "posted"),
          inArray(
            journalEntries.sourceId,
            previousReversals.map((row) => row.id),
          ),
        ),
      );
    if (previousEntries.length !== previousReversals.length) {
      throw new Error(
        "Conflict: historical payment reversals without ledger entries must be reconciled before another reversal",
      );
    }
  }

  const [original] = await tx
    .select()
    .from(journalEntries)
    .where(
      and(
        eq(journalEntries.businessId, payment.businessId),
        eq(journalEntries.sourceType, "expense_payment"),
        eq(journalEntries.sourceId, payment.id),
        eq(journalEntries.status, "posted"),
      ),
    )
    .limit(1);
  if (!original) {
    throw new Error(
      "Conflict: historical payment has no ledger entry; reconcile it explicitly before reversal",
    );
  }
  const originalLines = await tx
    .select()
    .from(journalEntryLines)
    .where(eq(journalEntryLines.journalEntryId, original.id))
    .orderBy(journalEntryLines.lineNumber);
  const lines = reverseJournalLinesByAmount(
    originalLines.map(toJournalLine),
    alreadyReversedAmount,
    reversalAmount,
  );
  if (payment.paymentSource === "personal_funds") {
    const payable = await getSystemAccount(
      tx,
      payment.businessId,
      "founder_reimbursement_payable",
      "liability",
    );
    const payableDebitMinor = lines
      .filter((line) => line.accountId === payable.id)
      .reduce(
        (total, line) =>
          total + parseDecimalToScaledBigInt(line.debitAmount, 2),
        0n,
      );
    if (payableDebitMinor > 0n) {
      const currentPayable = await getFounderExpenseAccountBalance(
        tx,
        payment.businessId,
        payment.expenseId,
        payment.paidByUserId,
        "founder_reimbursement_payable",
      );
      if (currentPayable.balanceMinor < payableDebitMinor) {
        throw new Error(
          "Conflict: reverse outstanding reimbursement settlements before reversing this founder payment",
        );
      }
    }
  }
  return lines;
}

export async function postExpensePaymentReversalInTransaction(
  tx: Transaction,
  actor: AuthenticatedContext,
  payment: PaymentRecord,
  reversal: typeof expensePaymentReversals.$inferSelect,
  alreadyReversedAmount: string,
) {
  const lines = await prepareExpensePaymentReversalLinesInTransaction(
    tx,
    payment,
    alreadyReversedAmount,
    reversal.amount,
    reversal.id,
  );
  return postJournalEntryInTransaction(tx, actor, {
    businessId: payment.businessId,
    entryDate: currentDateInAddisAbaba(),
    description: `Reversal of expense payment ${payment.id}: ${reversal.reason}`,
    idempotencyKey: `expense-payment-reversal:${reversal.id}`,
    sourceEvent: { type: "expense_payment_reversal", id: reversal.id },
    lines,
  });
}

export async function findExpenseFundingTreatment(
  tx: Transaction,
  businessId: string,
  expenseId: string,
  revisionNumber: number,
): Promise<ExpenseFundingTreatment> {
  const { round } = await findApprovalEntry(
    tx,
    businessId,
    expenseId,
    revisionNumber,
  );
  if (!round.fundingTreatment) {
    throw new Error("Conflict: approved expense funding treatment is missing");
  }
  return round.fundingTreatment;
}

export async function getFounderExpenseAccountBalance(
  tx: Transaction,
  businessId: string,
  expenseId: string,
  founderUserId: string,
  systemKey: string,
) {
  const account = await getSystemAccount(
    tx,
    businessId,
    systemKey,
    systemKey === "founder_capital_contributions" ? "equity" : "liability",
  );
  const rows = await tx
    .select({
      debitAmount: journalEntryLines.debitAmount,
      creditAmount: journalEntryLines.creditAmount,
    })
    .from(journalEntryLines)
    .innerJoin(
      journalEntries,
      eq(journalEntryLines.journalEntryId, journalEntries.id),
    )
    .where(
      and(
        eq(journalEntryLines.businessId, businessId),
        eq(journalEntryLines.sourceExpenseId, expenseId),
        eq(journalEntryLines.founderUserId, founderUserId),
        eq(journalEntryLines.accountId, account.id),
        eq(journalEntries.status, "posted"),
      ),
    );
  const balance = rows.reduce(
    (total, row) =>
      total +
      parseDecimalToScaledBigInt(row.creditAmount, 2) -
      parseDecimalToScaledBigInt(row.debitAmount, 2),
    0n,
  );
  return {
    account,
    balanceMinor: balance,
    balance: formatScaledBigIntToDecimal(balance, 2),
  };
}

export function sumNetPaymentAmounts(
  amounts: readonly string[],
  reversals: readonly string[],
) {
  const paidMinor = parseDecimalToScaledBigInt(sumMonetaryAmounts(amounts), 2);
  const reversedMinor = parseDecimalToScaledBigInt(
    sumMonetaryAmounts(reversals),
    2,
  );
  if (reversedMinor > paidMinor) {
    throw new Error("Conflict: reversals exceed their original payment");
  }
  return formatScaledBigIntToDecimal(paidMinor - reversedMinor, 2);
}
