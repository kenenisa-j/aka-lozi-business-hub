import {
  formatScaledBigIntToDecimal,
  parseDecimalToScaledBigInt,
} from "./money.ts";
import { splitExpenseEquallyMinor } from "./reimbursements.ts";

export type ExpenseFundingTreatment =
  | "company_funds"
  | "personal_funds"
  | "founder_loan"
  | "capital_contribution";

export interface ExpenseAllocationSnapshot {
  founderUserId: string;
  allocationAmount: string;
  allocationOrder: number;
}

export function createEqualExpenseAllocations(
  amount: string,
  founderUserIds: readonly string[],
): ExpenseAllocationSnapshot[] {
  if (founderUserIds.length !== 3 || new Set(founderUserIds).size !== 3) {
    throw new Error("Exactly three distinct founders are required");
  }
  const amountMinor = parseDecimalToScaledBigInt(amount, 2);
  const allocations = splitExpenseEquallyMinor(amountMinor, founderUserIds.length);
  return founderUserIds.map((founderUserId, index) => ({
    founderUserId,
    allocationAmount: formatScaledBigIntToDecimal(allocations[index], 2),
    allocationOrder: index + 1,
  }));
}

export function classifyPersonalPayment(
  treatment: Exclude<ExpenseFundingTreatment, "company_funds">,
  paymentAmount: string,
  founderAllocation: string,
  priorPersonalPaid: string,
) {
  const paymentMinor = parseDecimalToScaledBigInt(paymentAmount, 2);
  const allocationMinor = parseDecimalToScaledBigInt(founderAllocation, 2);
  const priorPaidMinor = parseDecimalToScaledBigInt(priorPersonalPaid, 2);
  if (paymentMinor <= 0n || allocationMinor < 0n || priorPaidMinor < 0n) {
    throw new Error("Personal funding amounts must be nonnegative and payment positive");
  }

  if (treatment === "personal_funds") {
    const remainingOwnShare =
      allocationMinor > priorPaidMinor ? allocationMinor - priorPaidMinor : 0n;
    const capitalMinor =
      paymentMinor < remainingOwnShare ? paymentMinor : remainingOwnShare;
    return {
      capitalContribution: formatScaledBigIntToDecimal(capitalMinor, 2),
      reimbursementPayable: formatScaledBigIntToDecimal(
        paymentMinor - capitalMinor,
        2,
      ),
      founderLoanPayable: "0.00",
    };
  }

  if (treatment === "founder_loan") {
    return {
      capitalContribution: "0.00",
      reimbursementPayable: "0.00",
      founderLoanPayable: formatScaledBigIntToDecimal(paymentMinor, 2),
    };
  }

  return {
    capitalContribution: formatScaledBigIntToDecimal(paymentMinor, 2),
    reimbursementPayable: "0.00",
    founderLoanPayable: "0.00",
  };
}
