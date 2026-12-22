export interface SettlementFounder {
  founderUserId: string;
  founderName: string | null;
  reimbursementPayable: string;
  founderLoansPayable: string;
}

export interface SettlementLine {
  key: string;
  kind: "share" | "loan";
  /** Who the money is owed to. */
  toName: string;
  /** Whose share it is (for "share" lines). */
  fromName: string | null;
  cents: number;
}

const toCents = (value: string): number => Math.round(Number.parseFloat(value || "0") * 100) || 0;

const nameOf = (f: SettlementFounder) => f.founderName || "Founding Partner";

/**
 * Who owes whom, in plain terms. A reimbursement covers the other founders'
 * shares of what a founder paid, so it is split evenly between the others
 * (the odd cent goes to the first). A founder loan is owed to that founder by
 * the business.
 */
export function buildSettlements(founders: readonly SettlementFounder[]): SettlementLine[] {
  const lines: SettlementLine[] = [];
  for (const payer of founders) {
    const others = founders.filter((f) => f.founderUserId !== payer.founderUserId);
    const total = toCents(payer.reimbursementPayable);
    if (total > 0 && others.length > 0) {
      const each = Math.floor(total / others.length);
      let rest = total - each * others.length;
      for (const other of others) {
        const cents = each + (rest > 0 ? 1 : 0);
        if (rest > 0) rest -= 1;
        lines.push({
          key: `share-${other.founderUserId}-${payer.founderUserId}`,
          kind: "share",
          toName: nameOf(payer),
          fromName: nameOf(other),
          cents,
        });
      }
    }
    const loan = toCents(payer.founderLoansPayable);
    if (loan > 0) {
      lines.push({ key: `loan-${payer.founderUserId}`, kind: "loan", toName: nameOf(payer), fromName: null, cents: loan });
    }
  }
  return lines;
}
