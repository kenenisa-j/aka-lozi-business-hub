import { createHash } from "node:crypto";

/** Pure cash rules (closing and handover). Money is whole cents (bigint). No database, no framework. */

export interface DaySale {
  id: string;
  saleNumber: number;
  paymentMethod: string;
  amountMinor: bigint;
  status: string; // confirmed | voided
  soldAt: string;
}

export interface DayFigures {
  salesCount: number;
  totalMinor: bigint;
  cashMinor: bigint;
  transferMinor: bigint;
  mobileMinor: bigint;
  voidedCount: number;
  voidedMinor: bigint;
}

/** Voided sales never count as revenue. Returns are not recorded by the app yet, so none are subtracted. */
export function dayFigures(sales: readonly DaySale[]): DayFigures {
  const f: DayFigures = { salesCount: 0, totalMinor: 0n, cashMinor: 0n, transferMinor: 0n, mobileMinor: 0n, voidedCount: 0, voidedMinor: 0n };
  for (const s of sales) {
    if (s.status === "voided") {
      f.voidedCount += 1;
      f.voidedMinor += s.amountMinor;
      continue;
    }
    f.salesCount += 1;
    f.totalMinor += s.amountMinor;
    if (s.paymentMethod === "cash") f.cashMinor += s.amountMinor;
    else if (s.paymentMethod === "bank_transfer") f.transferMinor += s.amountMinor;
    else if (s.paymentMethod === "mobile_money") f.mobileMinor += s.amountMinor;
  }
  return f;
}

export type CashOutcome = "balanced" | "shortage" | "overage";

/** Opening cash is not tracked, so expected cash is the day's eligible cash sales. Difference = counted - expected. */
export function reconcileCash(expectedMinor: bigint, countedMinor: bigint): { differenceMinor: bigint; outcome: CashOutcome } {
  const differenceMinor = countedMinor - expectedMinor;
  return { differenceMinor, outcome: differenceMinor === 0n ? "balanced" : differenceMinor < 0n ? "shortage" : "overage" };
}

export function requiresExplanation(differenceMinor: bigint): boolean {
  return differenceMinor !== 0n;
}

/**
 * What changed after a closing was submitted: sales that arrived late (not in the snapshot)
 * and sales voided since. Never merged silently; the founder decides.
 */
export function lateChanges(snapshot: ReadonlyArray<{ saleId: string; status: string }>, now: readonly DaySale[]) {
  const known = new Map(snapshot.map((s) => [s.saleId, s.status]));
  const late = now.filter((s) => !known.has(s.id));
  const voidedSince = now.filter((s) => known.get(s.id) === "confirmed" && s.status === "voided");
  return { late, voidedSince, changed: late.length > 0 || voidedSince.length > 0 };
}

export interface BalanceInput {
  collectedMinor: bigint; // eligible cash from valid cash sales
  confirmedMinor: bigint; // received amounts on confirmed and partly confirmed handovers
  pendingMinor: bigint; // declared on submitted handovers (not yet confirmed)
  disputedMinor: bigint; // declared on disputed handovers
  adjustmentMinor: bigint; // signed founder-authorized adjustments from closings (shortage negative)
}

/**
 * Outstanding cash accountability = eligible cash collected - confirmed cash handed over
 * +/- explicitly authorized adjustments. Pending and disputed amounts are shown, never deducted.
 */
export function balance(i: BalanceInput) {
  return {
    collectedMinor: i.collectedMinor,
    confirmedMinor: i.confirmedMinor,
    pendingMinor: i.pendingMinor,
    disputedMinor: i.disputedMinor,
    adjustmentMinor: i.adjustmentMinor,
    outstandingMinor: i.collectedMinor - i.confirmedMinor + i.adjustmentMinor,
  };
}

/** What a founder's confirmation amounts to. A smaller amount is a partial confirmation. */
export function confirmationOutcome(declaredMinor: bigint, receivedMinor: bigint) {
  if (receivedMinor < 0n) throw new Error("Conflict: the received amount cannot be negative");
  const differenceMinor = receivedMinor - declaredMinor;
  return {
    differenceMinor,
    status: receivedMinor < declaredMinor ? ("partially_confirmed" as const) : ("confirmed" as const),
    unconfirmedMinor: receivedMinor < declaredMinor ? declaredMinor - receivedMinor : 0n,
    overageMinor: receivedMinor > declaredMinor ? receivedMinor - declaredMinor : 0n,
  };
}

export function closingHash(clientId: string, date: string, countedMinor: bigint, explanation: string | null, notes: string | null): string {
  return createHash("sha256").update(JSON.stringify({ c: clientId, d: date, m: countedMinor.toString(), e: explanation, n: notes })).digest("hex");
}

export function handoverHash(clientId: string, founderId: string, amountMinor: bigint, at: string, date: string | null, closingId: string | null, notes: string | null): string {
  return createHash("sha256")
    .update(JSON.stringify({ c: clientId, f: founderId, a: amountMinor.toString(), t: at, d: date, k: closingId, n: notes }))
    .digest("hex");
}
