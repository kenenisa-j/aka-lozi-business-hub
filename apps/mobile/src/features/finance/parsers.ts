import { sumMoney } from "@/lib/decimal";
import { InvalidPayloadError } from "@/features/dashboard/parsers";

export interface FinancialAccountDetail {
  id: string;
  name: string;
  accountType: string;
  currency: string;
  openingBalance: string;
  isActive: boolean;
  ledgerAccountId: string | null;
  createdAt: string | null;
}

export interface DetailedFounderBalanceRow {
  founderUserId: string;
  founderName: string | null;
  capitalContributions: string;
  founderLoansPayable: string;
  reimbursementPayable: string;
  salaryPayable: string;
  totalPayable: string;
  advancesReceivable: string;
  withdrawals: string;
  profitDistributions: string;
}

export interface DetailedFounderBalances {
  currency: string;
  founders: DetailedFounderBalanceRow[];
  totalFounderPayable: string;
  totalFounderReceivable: string;
}

export interface FounderFinanceTransaction {
  id: string;
  founderUserId: string | null;
  relatedTransactionId: string | null;
  financialAccountId: string | null;
  transactionType: string;
  amount: string;
  currency: string;
  transactionDate: string;
  description: string;
  counterparty: string | null;
  paymentMethod: string | null;
  externalReference: string | null;
  notes: string | null;
  status: string;
  resultJournalEntryId: string | null;
  postedByUserId: string | null;
  postedAt: string | null;
  createdByUserId: string | null;
  createdAt: string | null;
}

export interface FounderTransactionApproval {
  id: string;
  founderUserId: string;
  decision: string;
  comment: string | null;
  decidedAt: string | null;
}

export interface FounderTransactionDetail {
  transaction: FounderFinanceTransaction;
  approvals: FounderTransactionApproval[];
}

type Rec = Record<string, unknown>;

function isRecord(value: unknown): value is Rec {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function str(value: unknown): string | null {
  return typeof value === "string" ? value : null;
}

function parseAccount(a: Rec): FinancialAccountDetail | null {
  const id = str(a.id);
  const name = str(a.name);
  if (!id || !name) return null;
  return {
    id,
    name,
    accountType: str(a.accountType) ?? "other",
    currency: str(a.currency) ?? "ETB",
    openingBalance: str(a.openingBalance) ?? "0.00",
    isActive: a.isActive !== false,
    ledgerAccountId: str(a.ledgerAccountId),
    createdAt: str(a.createdAt),
  };
}

export function parseFinancialAccountsList(
  payload: unknown,
): FinancialAccountDetail[] {
  if (!isRecord(payload) || !Array.isArray(payload.accounts)) {
    throw new InvalidPayloadError("financial accounts");
  }
  return payload.accounts
    .filter(isRecord)
    .map(parseAccount)
    .filter((item): item is FinancialAccountDetail => item !== null);
}

export function parseFinancialAccountDetail(
  payload: unknown,
): FinancialAccountDetail {
  if (!isRecord(payload) || !isRecord(payload.account)) {
    throw new InvalidPayloadError("financial account");
  }
  const parsed = parseAccount(payload.account);
  if (!parsed) {
    throw new InvalidPayloadError("financial account");
  }
  return parsed;
}

export function parseDetailedFounderBalances(
  payload: unknown,
): DetailedFounderBalances {
  if (
    !isRecord(payload) ||
    !Array.isArray(payload.founders) ||
    typeof payload.totalFounderPayable !== "string" ||
    typeof payload.totalFounderReceivable !== "string"
  ) {
    throw new InvalidPayloadError("founder balances");
  }
  const founders: DetailedFounderBalanceRow[] = payload.founders
    .filter(isRecord)
    .flatMap((f) => {
      const founderUserId = str(f.founderUserId);
      if (!founderUserId) return [];
      return [
        {
          founderUserId,
          founderName: str(f.founderName),
          capitalContributions: str(f.capitalContributions) ?? "0.00",
          founderLoansPayable: str(f.founderLoansPayable) ?? "0.00",
          reimbursementPayable: str(f.reimbursementPayable) ?? "0.00",
          salaryPayable: str(f.salaryPayable) ?? "0.00",
          totalPayable: str(f.totalPayable) ?? "0.00",
          advancesReceivable: str(f.advancesReceivable) ?? "0.00",
          withdrawals: str(f.withdrawals) ?? "0.00",
          profitDistributions: str(f.profitDistributions) ?? "0.00",
        },
      ];
    });
  return {
    currency: str(payload.currency) ?? "ETB",
    founders,
    totalFounderPayable: payload.totalFounderPayable,
    totalFounderReceivable: payload.totalFounderReceivable,
  };
}

function parseTransaction(t: Rec): FounderFinanceTransaction | null {
  const id = str(t.id);
  const transactionType = str(t.transactionType);
  const amount = str(t.amount);
  const status = str(t.status);
  if (!id || !transactionType || !amount || !status) return null;
  return {
    id,
    founderUserId: str(t.founderUserId),
    relatedTransactionId: str(t.relatedTransactionId),
    financialAccountId: str(t.financialAccountId),
    transactionType,
    amount,
    currency: str(t.currency) ?? "ETB",
    transactionDate: str(t.transactionDate) ?? "",
    description: str(t.description) ?? "",
    counterparty: str(t.counterparty),
    paymentMethod: str(t.paymentMethod),
    externalReference: str(t.externalReference),
    notes: str(t.notes),
    status,
    resultJournalEntryId: str(t.resultJournalEntryId),
    postedByUserId: str(t.postedByUserId),
    postedAt: str(t.postedAt),
    createdByUserId: str(t.createdByUserId),
    createdAt: str(t.createdAt),
  };
}

export function parseFounderTransactionsList(
  payload: unknown,
): FounderFinanceTransaction[] {
  if (!isRecord(payload) || !Array.isArray(payload.transactions)) {
    throw new InvalidPayloadError("founder transactions");
  }
  return payload.transactions
    .filter(isRecord)
    .map(parseTransaction)
    .filter((item): item is FounderFinanceTransaction => item !== null);
}

export function parseFounderTransactionDetail(
  payload: unknown,
): FounderTransactionDetail {
  if (!isRecord(payload) || !isRecord(payload.transaction)) {
    throw new InvalidPayloadError("founder transaction detail");
  }
  const transaction = parseTransaction(payload.transaction);
  if (!transaction) {
    throw new InvalidPayloadError("founder transaction detail");
  }
  const rawApprovals = Array.isArray(payload.approvals)
    ? payload.approvals
    : [];
  const approvals: FounderTransactionApproval[] = rawApprovals
    .filter(isRecord)
    .flatMap((a) => {
      const id = str(a.id);
      const founderUserId = str(a.founderUserId);
      const decision = str(a.decision);
      if (!id || !founderUserId || !decision) return [];
      return [
        {
          id,
          founderUserId,
          decision,
          comment: str(a.comment),
          decidedAt: str(a.decidedAt),
        },
      ];
    });
  return { transaction, approvals };
}

export const CONTRIBUTION_TYPES = new Set([
  "capital_contribution",
  "additional_capital_investment",
]);

/**
 * Exact total of money rows (BigInt cents via the shared `sumMoney`).
 * Returns null — rather than a wrong figure — when any amount is not a valid
 * decimal or the rows mix currencies. An empty list totals "0.00" ETB.
 */
export function sumDecimalAmounts(
  items: readonly { amount: string; currency?: string }[],
): { amount: string; currency: string } | null {
  const currencies = new Set(items.map((item) => item.currency ?? "ETB"));
  if (currencies.size > 1) return null;
  const amount = sumMoney(items.map((item) => item.amount));
  if (amount === null) return null;
  return { amount, currency: [...currencies][0] ?? "ETB" };
}
