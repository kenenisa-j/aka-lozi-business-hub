/**
 * Runtime parsers for the `/api/v1/businesses/{businessId}/*` responses used by
 * the dashboard. Shapes were derived from the backend handlers and services:
 *
 * - GET expenses            -> { expenses: Expense[] }            (all rows, newest first)
 * - GET approval-inbox      -> { approvals: InboxItem[] }         (partners only)
 * - GET founder-balances    -> FounderBalances                    (finance.view)
 * - GET financial-accounts  -> { accounts: FinancialAccount[] }   (finance.view)
 * - GET inventory-items     -> { items: InventoryItem[] }         (procurement.view)
 *
 * Money fields are decimal strings (Postgres numeric) and are never converted
 * to floating point.
 */

export interface ExpenseSummary {
  id: string;
  referenceNumber: string;
  description: string;
  amount: string;
  currency: string;
  expenseDate: string;
  status: string;
  paymentStatus: string | null;
}

export interface ApprovalInboxItem {
  approvalId: string;
  expenseId: string;
  referenceNumber: string;
  description: string;
  amount: string;
  currency: string;
  submittedAt: string | null;
}

export interface FounderBalanceRow {
  founderUserId: string;
  founderName: string | null;
  capitalContributions: string;
  totalPayable: string;
  advancesReceivable: string;
}

export interface FounderBalances {
  currency: string;
  founders: FounderBalanceRow[];
  totalFounderPayable: string;
  totalFounderReceivable: string;
}

export interface FinancialAccountSummary {
  id: string;
  name: string;
  accountType: string;
  currency: string;
  isActive: boolean;
}

export interface InventoryItemSummary {
  id: string;
  itemCode: string;
  name: string;
  category: string;
  baseUnit: string;
  isStockTracked: boolean;
}

export class InvalidPayloadError extends Error {
  constructor(what: string) {
    super(`Unexpected ${what} data from server.`);
    this.name = "InvalidPayloadError";
  }
}

type Rec = Record<string, unknown>;

function isRecord(value: unknown): value is Rec {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function str(value: unknown): string | null {
  return typeof value === "string" ? value : null;
}

function listOf<T>(
  payload: unknown,
  key: string,
  what: string,
  parseItem: (item: Rec) => T | null,
): T[] {
  if (!isRecord(payload) || !Array.isArray(payload[key])) {
    throw new InvalidPayloadError(what);
  }
  return (payload[key] as unknown[])
    .filter(isRecord)
    .map(parseItem)
    .filter((item): item is T => item !== null);
}

export function parseExpenses(payload: unknown): ExpenseSummary[] {
  return listOf(payload, "expenses", "expense", (e) => {
    const id = str(e.id);
    const amount = str(e.amount);
    const status = str(e.status);
    if (!id || !amount || !status) return null;
    return {
      id,
      referenceNumber: str(e.referenceNumber) ?? "—",
      description: str(e.description) ?? "",
      amount,
      currency: str(e.currency) ?? "ETB",
      expenseDate: str(e.expenseDate) ?? "",
      status,
      paymentStatus: str(e.paymentStatus),
    };
  });
}

export function parseApprovalInbox(payload: unknown): ApprovalInboxItem[] {
  return listOf(payload, "approvals", "approval", (a) => {
    const approvalId = str(a.approvalId);
    const expenseId = str(a.expenseId);
    const amount = str(a.amount);
    if (!approvalId || !expenseId || !amount) return null;
    return {
      approvalId,
      expenseId,
      referenceNumber: str(a.referenceNumber) ?? "—",
      description: str(a.description) ?? "",
      amount,
      currency: str(a.currency) ?? "ETB",
      submittedAt: str(a.submittedAt),
    };
  });
}

export function parseFounderBalances(payload: unknown): FounderBalances {
  if (
    !isRecord(payload) ||
    !Array.isArray(payload.founders) ||
    typeof payload.totalFounderPayable !== "string" ||
    typeof payload.totalFounderReceivable !== "string"
  ) {
    throw new InvalidPayloadError("founder balance");
  }
  const founders = payload.founders.filter(isRecord).flatMap((f) => {
    const founderUserId = str(f.founderUserId);
    if (!founderUserId) return [];
    return [
      {
        founderUserId,
        founderName: str(f.founderName),
        capitalContributions: str(f.capitalContributions) ?? "0.00",
        totalPayable: str(f.totalPayable) ?? "0.00",
        advancesReceivable: str(f.advancesReceivable) ?? "0.00",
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

export function parseFinancialAccounts(payload: unknown): FinancialAccountSummary[] {
  return listOf(payload, "accounts", "financial account", (a) => {
    const id = str(a.id);
    const name = str(a.name);
    if (!id || !name) return null;
    return {
      id,
      name,
      accountType: str(a.accountType) ?? "other",
      currency: str(a.currency) ?? "ETB",
      isActive: a.isActive !== false,
    };
  });
}

export function parseInventoryItems(payload: unknown): InventoryItemSummary[] {
  return listOf(payload, "items", "inventory", (i) => {
    const id = str(i.id);
    const name = str(i.name);
    if (!id || !name) return null;
    return {
      id,
      itemCode: str(i.itemCode) ?? "",
      name,
      category: str(i.category) ?? "",
      baseUnit: str(i.baseUnit) ?? "",
      isStockTracked: i.isStockTracked !== false,
    };
  });
}

/** Counts expenses per status, in a stable display order. */
export function countExpensesByStatus(
  expenses: readonly ExpenseSummary[],
): { status: string; count: number }[] {
  const order = ["draft", "pending_approval", "approved", "posted", "rejected", "voided"];
  const counts = new Map<string, number>();
  for (const expense of expenses) {
    counts.set(expense.status, (counts.get(expense.status) ?? 0) + 1);
  }
  const known = order
    .filter((status) => counts.has(status))
    .map((status) => ({ status, count: counts.get(status) ?? 0 }));
  const unknown = [...counts.entries()]
    .filter(([status]) => !order.includes(status))
    .map(([status, count]) => ({ status, count }));
  return [...known, ...unknown];
}

const EXCLUDED_TOTAL_STATUSES = new Set(["rejected", "voided"]);

/**
 * Sums non-rejected, non-voided expense amounts using integer-cent BigInt math
 * so decimal ETB amounts are never rounded through floating point.
 */
export function sumActiveExpenseAmounts(
  expenses: readonly ExpenseSummary[],
): { amount: string; currency: string; activeCount: number } {
  let totalCents = 0n;
  let activeCount = 0;
  let currency = "ETB";

  for (const expense of expenses) {
    if (EXCLUDED_TOTAL_STATUSES.has(expense.status)) {
      continue;
    }
    if (activeCount === 0 && expense.currency) {
      currency = expense.currency;
    }
    const match = /^(\d+)(?:\.(\d{1,2}))?$/.exec(expense.amount.trim());
    if (match) {
      const whole = BigInt(match[1] ?? "0");
      const frac = BigInt((match[2] ?? "").padEnd(2, "0"));
      totalCents += whole * 100n + frac;
    }
    activeCount += 1;
  }

  const wholePart = totalCents / 100n;
  const fracPart = (totalCents % 100n).toString().padStart(2, "0");
  return {
    amount: `${wholePart.toString()}.${fracPart}`,
    currency,
    activeCount,
  };
}
