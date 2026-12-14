import {
  formatScaledBigIntToDecimal,
  parseDecimalToScaledBigInt,
} from "./money.ts";

export interface FounderAllocation {
  userId: string;
  allocationMinor: bigint;
  personalPaidMinor: bigint;
  netPositionMinor: bigint;
}

export interface ReimbursementSummary {
  expenseAmountMinor: bigint;
  allocations: FounderAllocation[];
  totalPersonalPaidMinor: bigint;
  companyReimbursementObligationMinor: bigint;
  settledPersonalPaidMinor: bigint;
}

export function splitExpenseEquallyMinor(
  expenseAmountMinor: bigint,
  founderCount: number,
): bigint[] {
  if (expenseAmountMinor <= 0n) {
    throw new Error("Expense amount must be positive");
  }
  if (!Number.isInteger(founderCount) || founderCount <= 0) {
    throw new Error("Founder count must be a positive integer");
  }

  const base = expenseAmountMinor / BigInt(founderCount);
  const remainder = expenseAmountMinor % BigInt(founderCount);
  return Array.from({ length: founderCount }, (_, index) =>
    base + (BigInt(index) < remainder ? 1n : 0n),
  );
}

export function calculateReimbursementSummary(
  expenseAmount: string,
  founderUserIds: readonly string[],
  personalPaidByFounder: ReadonlyMap<string, string>,
): ReimbursementSummary {
  if (founderUserIds.length === 0) {
    throw new Error("At least one founder is required");
  }
  if (new Set(founderUserIds).size !== founderUserIds.length) {
    throw new Error("Founder user IDs must be unique");
  }

  const expenseAmountMinor = parseDecimalToScaledBigInt(expenseAmount, 2);
  const allocationsMinor = splitExpenseEquallyMinor(
    expenseAmountMinor,
    founderUserIds.length,
  );

  let totalPersonalPaidMinor = 0n;
  let companyReimbursementObligationMinor = 0n;
  let settledPersonalPaidMinor = 0n;
  const allocations = founderUserIds.map((userId, index) => {
    const personalPaid = personalPaidByFounder.get(userId) ?? "0.00";
    const personalPaidMinor = parseDecimalToScaledBigInt(personalPaid, 2);
    if (personalPaidMinor < 0n) {
      throw new Error("Personal paid amount cannot be negative");
    }

    const allocationMinor = allocationsMinor[index];
    const netPositionMinor = personalPaidMinor - allocationMinor;
    totalPersonalPaidMinor += personalPaidMinor;

    if (netPositionMinor > 0n) {
      companyReimbursementObligationMinor += netPositionMinor;
    } else if (netPositionMinor < 0n) {
      settledPersonalPaidMinor += personalPaidMinor;
    } else {
      settledPersonalPaidMinor += personalPaidMinor;
    }

    return {
      userId,
      allocationMinor,
      personalPaidMinor,
      netPositionMinor,
    };
  });

  return {
    expenseAmountMinor,
    allocations,
    totalPersonalPaidMinor,
    companyReimbursementObligationMinor,
    settledPersonalPaidMinor,
  };
}

export function formatReimbursementSummary(summary: ReimbursementSummary) {
  return {
    expenseAmount: formatScaledBigIntToDecimal(
      summary.expenseAmountMinor,
      2,
    ),
    allocations: summary.allocations.map((allocation) => ({
      userId: allocation.userId,
      ownShare: formatScaledBigIntToDecimal(allocation.allocationMinor, 2),
      personalPaid: formatScaledBigIntToDecimal(
        allocation.personalPaidMinor,
        2,
      ),
      netPosition: formatScaledBigIntToDecimal(
        allocation.netPositionMinor,
        2,
      ),
    })),
    totalPersonalPaid: formatScaledBigIntToDecimal(
      summary.totalPersonalPaidMinor,
      2,
    ),
    companyReimbursementObligation: formatScaledBigIntToDecimal(
      summary.companyReimbursementObligationMinor,
      2,
    ),
  };
}
