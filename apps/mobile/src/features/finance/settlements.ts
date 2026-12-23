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
  toId: string;
  fromId: string | null;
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
          toId: payer.founderUserId,
          fromId: other.founderUserId,
          cents,
        });
      }
    }
    const loan = toCents(payer.founderLoansPayable);
    if (loan > 0) {
      lines.push({ key: `loan-${payer.founderUserId}`, kind: "loan", toName: nameOf(payer), fromName: null, toId: payer.founderUserId, fromId: null, cents: loan });
    }
  }
  return lines;
}

export interface StatementLine {
  key: string;
  /** The other person, or "the business" for a loan. */
  otherName: string;
  cents: number;
  kind: "share" | "loan";
}

export interface FounderStatement {
  founderUserId: string;
  founderName: string;
  /** What others (or the business) owe this founder. */
  owedToThem: StatementLine[];
  /** What this founder owes other founders. */
  theyOwe: StatementLine[];
  owedToThemCents: number;
  theyOweCents: number;
}

/**
 * Each founder's own picture: who owes them, and whom they owe. Only the people involved
 * are listed, so a founder with nothing outstanding shows nothing, not a column of zeros.
 */
export function buildStatements(founders: readonly SettlementFounder[], lines: readonly SettlementLine[]): FounderStatement[] {
  return founders.map((f) => {
    const owedToThem: StatementLine[] = [];
    const theyOwe: StatementLine[] = [];
    for (const l of lines) {
      if (l.toId === f.founderUserId) {
        owedToThem.push({
          key: l.key,
          otherName: l.kind === "loan" ? "the business" : (l.fromName ?? "Founding Partner"),
          cents: l.cents,
          kind: l.kind,
        });
      }
      if (l.fromId === f.founderUserId) {
        theyOwe.push({ key: l.key, otherName: l.toName, cents: l.cents, kind: l.kind });
      }
    }
    const sum = (a: StatementLine[]) => a.reduce((t, x) => t + x.cents, 0);
    return {
      founderUserId: f.founderUserId,
      founderName: nameOf(f),
      owedToThem,
      theyOwe,
      owedToThemCents: sum(owedToThem),
      theyOweCents: sum(theyOwe),
    };
  });
}
