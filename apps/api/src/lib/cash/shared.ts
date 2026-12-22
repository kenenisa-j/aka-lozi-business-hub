import { and, eq, sql } from "drizzle-orm";
import { db } from "@/db";
import { chartOfAccounts, notifications, profiles } from "@/db/schema";
import { requireActiveMember, type AuthenticatedContext } from "@/lib/auth/authorization";
import { parseMoneyMinor } from "@/lib/sales/sale-math";
import { balance, type DaySale } from "./cash-rules";

export type Transaction = Parameters<Parameters<typeof db.transaction>[0]>[0];
export type Executor = Transaction | typeof db;

export const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
/** Operators are let in on purpose, only by the role checks in the cash and report services. */
export const OPERATOR_ACCESS = { allowSalesOperator: true } as const;
export const OPERATOR_ROLES = ["sales_operator"] as const;
export const FOUNDER_ROLES = ["partner"] as const;

export function assertId(value: string, what: string) {
  if (!UUID.test(value)) throw new Error(`Conflict: the ${what} id is not valid`);
}

export async function viewerRole(actor: AuthenticatedContext, businessId: string, tx: Executor = db) {
  assertId(businessId, "business");
  const member = await requireActiveMember(actor, businessId, tx, OPERATOR_ACCESS);
  return member.role;
}

export async function nameOf(tx: Executor, userId: string): Promise<string> {
  const [row] = await tx.select({ name: profiles.fullName }).from(profiles).where(eq(profiles.id, userId));
  return row?.name ?? "Team member";
}

export async function accountId(tx: Transaction, businessId: string, code: string): Promise<string> {
  const [row] = await tx
    .select({ id: chartOfAccounts.id, isActive: chartOfAccounts.isActive })
    .from(chartOfAccounts)
    .where(and(eq(chartOfAccounts.businessId, businessId), eq(chartOfAccounts.accountCode, code)));
  if (!row || !row.isActive) throw new Error(`Conflict: the ledger account ${code} is not available`);
  return row.id;
}

/** One notification per person per event; a retry hits the unique index and is skipped. */
export async function notify(
  tx: Transaction,
  businessId: string,
  recipients: readonly string[],
  note: { title: string; body: string | null; linkType: string; linkId: string; dedupeKey: string },
) {
  const unique = [...new Set(recipients)];
  if (unique.length === 0) return;
  await tx
    .insert(notifications)
    .values(
      unique.map((userId) => ({
        businessId,
        recipientUserId: userId,
        kind: "system",
        title: note.title,
        body: note.body,
        linkType: note.linkType,
        linkId: note.linkId,
        dedupeKey: `${note.dedupeKey}:${userId}`,
      })),
    )
    .onConflictDoNothing();
}

export async function founderIds(tx: Transaction, businessId: string, except: string): Promise<string[]> {
  const rows = (await tx.execute(sql`
    SELECT user_id::text AS user_id FROM business_members
     WHERE business_id = ${businessId} AND status = 'active' AND role = 'partner' AND user_id <> ${except}`)) as unknown as Array<{ user_id: string }>;
  return rows.map((r) => r.user_id);
}

/** Sales of one operator on one Africa/Addis_Ababa business date, voided ones included (flagged). */
export async function daySales(tx: Executor, businessId: string, operatorId: string, date: string): Promise<DaySale[]> {
  const rows = (await tx.execute(sql`
    SELECT id::text AS id, sale_number, payment_method, total_amount::text AS amount, status, sold_at
      FROM sales
     WHERE business_id = ${businessId} AND operator_user_id = ${operatorId}
       AND (sold_at AT TIME ZONE 'Africa/Addis_Ababa')::date = ${date}::date
     ORDER BY sold_at, sale_number`)) as unknown as Array<{
    id: string; sale_number: string; payment_method: string; amount: string; status: string; sold_at: Date | string;
  }>;
  return rows.map((r) => ({
    id: r.id,
    saleNumber: Number(r.sale_number),
    paymentMethod: r.payment_method,
    amountMinor: parseMoneyMinor(r.amount, "amount"),
    status: r.status,
    soldAt: new Date(r.sold_at).toISOString(),
  }));
}

/** Per operator: cash collected, confirmed, pending, disputed and adjustments. The single source of the outstanding figure. */
export async function operatorBalances(tx: Executor, businessId: string, operatorId?: string) {
  const who = operatorId ? sql`AND operator_user_id = ${operatorId}` : sql``;
  const collected = (await tx.execute(sql`
    SELECT operator_user_id::text AS op, COALESCE(SUM(total_amount), 0)::text AS total
      FROM sales WHERE business_id = ${businessId} AND status = 'confirmed' AND payment_method = 'cash' ${who}
     GROUP BY operator_user_id`)) as unknown as Array<{ op: string; total: string }>;
  const hand = (await tx.execute(sql`
    SELECT operator_user_id::text AS op,
           COALESCE(SUM(received_amount) FILTER (WHERE status IN ('confirmed', 'partially_confirmed')), 0)::text AS confirmed,
           COALESCE(SUM(declared_amount) FILTER (WHERE status = 'submitted'), 0)::text AS pending,
           COALESCE(SUM(declared_amount) FILTER (WHERE status = 'disputed'), 0)::text AS disputed,
           COALESCE(SUM(declared_amount - received_amount) FILTER (WHERE status = 'partially_confirmed'), 0)::text AS short
      FROM cash_handovers WHERE business_id = ${businessId} ${who}
     GROUP BY operator_user_id`)) as unknown as Array<{ op: string; confirmed: string; pending: string; disputed: string; short: string }>;
  const adj = (await tx.execute(sql`
    SELECT operator_user_id::text AS op, COALESCE(SUM(adjustment_amount), 0)::text AS total
      FROM daily_closings WHERE business_id = ${businessId} AND adjustment_journal_entry_id IS NOT NULL ${who}
     GROUP BY operator_user_id`)) as unknown as Array<{ op: string; total: string }>;
  const names = (await tx.execute(sql`
    SELECT user_id::text AS op, p.full_name FROM business_members m JOIN profiles p ON p.id = m.user_id
     WHERE m.business_id = ${businessId} AND m.role = 'sales_operator' ${operatorId ? sql`AND m.user_id = ${operatorId}` : sql``}`)) as unknown as Array<{ op: string; full_name: string }>;
  const signed = (v: string) => {
    const neg = v.startsWith("-");
    const m = parseMoneyMinor(neg ? v.slice(1) : v, "amount");
    return neg ? -m : m;
  };
  const ops = new Set([...collected.map((c) => c.op), ...hand.map((h) => h.op), ...adj.map((a) => a.op), ...names.map((n) => n.op)]);
  return [...ops].map((op) => {
    const c = collected.find((x) => x.op === op);
    const h = hand.find((x) => x.op === op);
    const a = adj.find((x) => x.op === op);
    const b = balance({
      collectedMinor: c ? signed(c.total) : 0n,
      confirmedMinor: h ? signed(h.confirmed) : 0n,
      pendingMinor: h ? signed(h.pending) : 0n,
      disputedMinor: h ? signed(h.disputed) : 0n,
      adjustmentMinor: a ? signed(a.total) : 0n,
    });
    return { operatorId: op, operatorName: names.find((n) => n.op === op)?.full_name ?? "Operator", unresolvedShortMinor: h ? signed(h.short) : 0n, ...b };
  });
}
