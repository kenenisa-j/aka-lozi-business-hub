import {
  formatScaledBigIntToDecimal,
  parseDecimalToScaledBigInt,
} from "./money.ts";

export interface JournalLineInput {
  accountId: string;
  description?: string | null;
  debitAmount: string;
  creditAmount: string;
  founderUserId?: string | null;
  financialAccountId?: string | null;
  expenseCategoryId?: string | null;
  sourceExpenseId?: string | null;
}

export interface NormalizedJournalLine {
  accountId: string;
  description: string | null;
  debitAmount: string;
  creditAmount: string;
  founderUserId: string | null;
  financialAccountId: string | null;
  expenseCategoryId: string | null;
  sourceExpenseId: string | null;
}

export interface BalancedJournalTotals {
  debitTotal: string;
  creditTotal: string;
}

function parseJournalAmount(value: string): bigint {
  try {
    return parseDecimalToScaledBigInt(value, 2);
  } catch {
    throw new Error(
      "Conflict: journal amounts must be decimal strings with at most two places",
    );
  }
}

export function normalizeJournalLines(
  lines: readonly JournalLineInput[],
): NormalizedJournalLine[] {
  if (lines.length < 2) {
    throw new Error("Conflict: a journal entry requires at least two lines");
  }

  const normalized = lines.map((line) => {
    const debitMinor = parseJournalAmount(line.debitAmount);
    const creditMinor = parseJournalAmount(line.creditAmount);
    if (debitMinor < 0n || creditMinor < 0n) {
      throw new Error("Conflict: journal debit and credit amounts cannot be negative");
    }
    if ((debitMinor === 0n) === (creditMinor === 0n)) {
      throw new Error(
        "Conflict: each journal line must have exactly one positive debit or credit",
      );
    }

    return {
      accountId: line.accountId,
      description: line.description?.trim() || null,
      debitAmount: formatScaledBigIntToDecimal(debitMinor, 2),
      creditAmount: formatScaledBigIntToDecimal(creditMinor, 2),
      founderUserId: line.founderUserId ?? null,
      financialAccountId: line.financialAccountId ?? null,
      expenseCategoryId: line.expenseCategoryId ?? null,
      sourceExpenseId: line.sourceExpenseId ?? null,
    };
  });

  const totals = calculateJournalTotals(normalized);
  if (totals.debitTotal !== totals.creditTotal) {
    throw new Error("Conflict: journal entry debits must equal credits");
  }
  return normalized;
}

export function calculateJournalTotals(
  lines: readonly Pick<NormalizedJournalLine, "debitAmount" | "creditAmount">[],
): BalancedJournalTotals {
  let debitMinor = 0n;
  let creditMinor = 0n;
  for (const line of lines) {
    debitMinor += parseJournalAmount(line.debitAmount);
    creditMinor += parseJournalAmount(line.creditAmount);
  }
  return {
    debitTotal: formatScaledBigIntToDecimal(debitMinor, 2),
    creditTotal: formatScaledBigIntToDecimal(creditMinor, 2),
  };
}

export function reverseJournalLines(
  lines: readonly NormalizedJournalLine[],
): NormalizedJournalLine[] {
  return lines.map((line) => ({
    ...line,
    debitAmount: line.creditAmount,
    creditAmount: line.debitAmount,
  }));
}

export function reverseJournalLinesByAmount(
  lines: readonly NormalizedJournalLine[],
  alreadyReversedAmount: string,
  reversalAmount: string,
): NormalizedJournalLine[] {
  const alreadyReversed = parseJournalAmount(alreadyReversedAmount);
  const reversalMinor = parseJournalAmount(reversalAmount);
  if (alreadyReversed < 0n || reversalMinor <= 0n) {
    throw new Error("Conflict: reversal amounts must be positive minor-unit values");
  }
  const debitTotal = lines.reduce(
    (total, line) => total + parseJournalAmount(line.debitAmount),
    0n,
  );
  const creditTotal = lines.reduce(
    (total, line) => total + parseJournalAmount(line.creditAmount),
    0n,
  );
  if (debitTotal <= 0n || debitTotal !== creditTotal) {
    throw new Error("Conflict: original journal entry must be balanced");
  }
  if (alreadyReversed + reversalMinor > debitTotal) {
    throw new Error("Conflict: reversal amount exceeds the remaining entry balance");
  }

  function getReversedSlices(side: "debitAmount" | "creditAmount") {
    let cursor = 0n;
    const slices = new Map<number, bigint>();
    for (let index = lines.length - 1; index >= 0; index -= 1) {
      const lineAmount = parseJournalAmount(lines[index][side]);
      if (lineAmount === 0n) {
        continue;
      }
      const start = cursor;
      const end = cursor + lineAmount;
      const requestedStart = alreadyReversed;
      const requestedEnd = alreadyReversed + reversalMinor;
      const overlapStart = start > requestedStart ? start : requestedStart;
      const overlapEnd = end < requestedEnd ? end : requestedEnd;
      if (overlapEnd > overlapStart) {
        slices.set(index, overlapEnd - overlapStart);
      }
      cursor = end;
    }
    return slices;
  }

  const debitSlices = getReversedSlices("debitAmount");
  const creditSlices = getReversedSlices("creditAmount");
  return lines.flatMap((line, index) => {
    const debitSlice = debitSlices.get(index) ?? 0n;
    const creditSlice = creditSlices.get(index) ?? 0n;
    const slice = debitSlice + creditSlice;
    if (slice === 0n) {
      return [];
    }
    return [
      {
        ...line,
        debitAmount: formatScaledBigIntToDecimal(creditSlice, 2),
        creditAmount: formatScaledBigIntToDecimal(debitSlice, 2),
      },
    ];
  });
}
