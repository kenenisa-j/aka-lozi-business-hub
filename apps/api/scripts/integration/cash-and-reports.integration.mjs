// Daily Closing, Cash Handover and Reports integration test.
// Runs the real service code against the development database inside ONE transaction
// that is always rolled back, so nothing is left behind.
// Run: npm run test:integration
import { randomUUID } from "node:crypto";

const { sql } = await import("drizzle-orm");
const { db } = await import("@/db");
const C = await import("@/lib/cash/closings");
const H = await import("@/lib/cash/handovers");
const R = await import("@/lib/reports/reports");
const S = await import("@/lib/sales/sales");
const P = await import("@/lib/sales/products");
const { addisDate } = await import("@/lib/sales/sale-math");

let pass = 0, fail = 0;
const ok = (c, m) => { if (c) { pass++; console.log("  ok  ", m); } else { fail++; console.log("  FAIL", m); } };
const rejects = async (fn, re, m) => {
  try { await fn(); fail++; console.log("  FAIL", m, "(no error)"); }
  catch (e) { if (re.test(e.message)) { pass++; console.log("  ok  ", m); } else { fail++; console.log("  FAIL", m, "->", e.message); } }
};
const rows = async (T, q) => Array.from(await T.execute(q));
const BIZ = "5b4b7c89-144f-4d56-ab04-8ced6409c884";
const TODAY = addisDate(new Date());
const realTx = db.transaction.bind(db);

try {
  await realTx(async (T) => {
    db.transaction = (fn) => T.transaction(fn);
    for (const k of ["select", "execute", "insert", "update", "delete"]) db[k] = T[k].bind(T);

    const partners = await rows(T, sql`select user_id from business_members where business_id=${BIZ} and role='partner' and status='active' order by user_id limit 3`);
    const spare = await rows(T, sql`select id from profiles where id not in (select user_id from business_members where business_id=${BIZ}) limit 1`);
    if (partners.length < 3 || !spare.length) throw new Error("need three founders and a spare profile");
    const F1 = { userId: partners[0].user_id, requestId: "t" }; // receives cash
    const F2 = { userId: partners[1].user_id, requestId: "t" }; // another founder
    const O1 = { userId: spare[0].id, requestId: "t" };
    const O2 = { userId: partners[2].user_id, requestId: "t" }; // a founder turned operator inside this rolled-back test
    const STRANGER = { userId: randomUUID(), requestId: "t" };
    const member = async (userId, role, name) => {
      await T.execute(sql`set local session_replication_role = replica`);
      await T.execute(sql`update profiles set full_name=${name} where id=${userId}`);
      await T.execute(sql`delete from business_members where business_id=${BIZ} and user_id=${userId}`);
      await T.execute(sql`insert into business_members(business_id,user_id,role,status) values (${BIZ},${userId},${role}::member_role,'active')`);
      await T.execute(sql`set local session_replication_role = origin`);
    };
    await member(O1.userId, "sales_operator", "IT Operator One");
    await member(O2.userId, "sales_operator", "IT Operator Two");

    // ---- fixtures: a product with stock, and sales
    const prod = await P.createSellableProduct(F1, { businessId: BIZ, name: "ITCASH", sizeLabel: "250g", price: "100.00" });
    await T.execute(sql`set local session_replication_role = replica`);
    await T.execute(sql`update product_prices set effective_from = now() - interval '1 day' where product_id=${prod.productId}`);
    await T.execute(sql`set local session_replication_role = origin`);
    await T.execute(sql`insert into inventory_stock_movements(business_id,inventory_item_id,source_type,source_id,movement_type,quantity_delta,unit,total_cost,balance_after,idempotency_key,created_by_user_id) select ${BIZ},${prod.inventoryItemId},'opening_stock',${randomUUID()},'opening_stock',100,base_unit,5000,100,${"it-" + randomUUID()},${F1.userId} from inventory_items where id=${prod.inventoryItemId}`);
    const sell = (actor, qty, method) => S.recordSale(actor, { businessId: BIZ, clientSaleId: randomUUID(), paymentMethod: method, soldAt: new Date().toISOString(), lines: [{ productId: prod.productId, quantity: String(qty), unitPrice: "100.00" }] });
    await sell(O1, 20, "cash"); // 2000.00
    await sell(O1, 10, "bank_transfer"); // 1000.00
    await sell(O1, 5, "mobile_money"); // 500.00
    const voidMe = await sell(O1, 3, "cash"); // 300.00, voided below
    await S.voidSale(F1, { businessId: BIZ, saleId: voidMe.sale.id, reason: "wrong entry", restoreStock: true });
    await sell(O2, 4, "cash"); // another operator: 400.00
    const journalCount = async () => Number((await rows(T, sql`select count(*)::int n from journal_entries`))[0].n);
    const j0 = await journalCount();

    console.log("1 closing: figures");
    const prev = await C.dayPreview(O1, { businessId: BIZ });
    ok(prev.figures.totalSales === "3500.00" && prev.figures.cashSales === "2000.00" && prev.figures.transferSales === "1000.00" && prev.figures.mobileSales === "500.00", "totals by payment method (3,500 = 2,000 + 1,000 + 500)");
    ok(prev.figures.voidedCount === 1 && prev.figures.voidedTotal === "300.00" && prev.figures.salesCount === 3, "the voided sale is not counted as revenue");
    ok(prev.figures.expectedCash === "2000.00" && prev.figures.openingCashTracked === false, "expected cash is the cash sales, and opening cash is stated as not tracked");
    ok(prev.figures.paymentVerification === "recorded_only", "bank and mobile money are marked as recorded, not verified");
    await rejects(() => C.dayPreview(F1, { businessId: BIZ }), /Forbidden/, "founders do not prepare closings");
    await rejects(() => C.dayPreview(O1, { businessId: BIZ, date: "2999-01-01" }), /future/, "no closing for a future date");

    console.log("2 closing: cash difference");
    const cid = randomUUID();
    const save = (actor, over = {}) => C.saveClosing(actor, { businessId: BIZ, clientClosingId: cid, businessDate: TODAY, countedCash: "1850.00", explanation: "Gave change from my own pocket", notes: null, submit: true, ...over });
    await rejects(() => save(O1, { explanation: null }), /short by 150\.00/, "a shortage needs an explanation");
    const draft = await save(O1, { submit: false, explanation: null });
    ok(draft.closing.status === "draft" && draft.closing.submitted === null, "a draft is saved without being submitted");
    const sub = await save(O1);
    ok(sub.closing.status === "submitted" && sub.closing.cashDifference === "-150.00" && sub.closing.outcome === "shortage", "submitted with a 150.00 shortage");
    ok(sub.closing.sales.length === 4 && sub.closing.version === 1, "the sales included are recorded with the submission");
    ok((await journalCount()) === j0, "submitting posts nothing to the books: no revenue again, no automatic adjustment");
    const again = await save(O1);
    ok(again.replayed === true && sub.closing.id === again.closing.id, "sending the same closing again is a replay");
    await rejects(() => save(O1, { countedCash: "1900.00" }), /already submitted/, "a submitted closing cannot be edited");
    await rejects(() => C.saveClosing(O1, { businessId: BIZ, clientClosingId: randomUUID(), businessDate: TODAY, countedCash: "2000.00", submit: true }), /already have a closing for this date/, "one closing per operator per date");
    const bal = await C.saveClosing(O2, { businessId: BIZ, clientClosingId: randomUUID(), businessDate: TODAY, countedCash: "400.00", submit: true });
    ok(bal.closing.outcome === "balanced" && bal.closing.cashDifference === "0.00", "a balanced closing needs no explanation");
    const over = await C.saveClosing(O1, { businessId: BIZ, clientClosingId: randomUUID(), businessDate: shift(TODAY, -1), countedCash: "10.00", explanation: "Customer overpaid", submit: true });
    ok(over.closing.outcome === "overage", "an overage is recognised");

    console.log("3 closing: privacy and permissions");
    await rejects(() => C.getClosing(O2, BIZ, sub.closing.id), /not found/i, "an operator cannot open another operator's closing");
    await rejects(() => C.reviewClosing(O1, { businessId: BIZ, closingId: sub.closing.id, action: "accept" }), /./, "an operator cannot review");
    await rejects(() => C.listClosings(STRANGER, { businessId: BIZ }), /./, "a stranger cannot list closings");
    ok((await C.listClosings(O1, { businessId: BIZ })).closings.every((x) => x.operatorName === "IT Operator One"), "an operator lists only their own");
    ok((await C.listClosings(F1, { businessId: BIZ, outcome: "shortage" })).closings.length >= 1, "founders list every closing, with filters");
    const ov = await C.closingOverview(F1, { businessId: BIZ });
    ok(ov.operators.some((o) => o.operatorName === "IT Operator One" && o.status === "submitted"), "the founder overview shows who has closed");

    console.log("4 closing: late sales never change the submitted figures");
    await sell(O1, 2, "cash");
    const detail = (await C.getClosing(F1, BIZ, sub.closing.id)).closing;
    ok(detail.submitted.cashSales === "2000.00" && detail.changesSinceSubmission.changed && detail.changesSinceSubmission.lateSales.length === 1, "the late sale is shown as a difference, the submitted cash stays 2,000.00");

    console.log("5 closing: founder review");
    await rejects(() => C.reviewClosing(F1, { businessId: BIZ, closingId: sub.closing.id, action: "needs_correction" }), /what needs to change/, "a correction request needs a comment");
    const rv = await C.reviewClosing(F1, { businessId: BIZ, closingId: sub.closing.id, action: "needs_correction", comment: "Include the late cash sale" });
    ok(rv.closing.status === "needs_correction" && rv.closing.review.comment === "Include the late cash sale", "needs correction, with the founder's comment");
    await rejects(() => C.reviewClosing(F1, { businessId: BIZ, closingId: sub.closing.id, action: "accept" }), /cannot be accepted/, "a closing waiting for correction cannot be accepted");
    const resub = await save(O1, { countedCash: "2200.00", explanation: null });
    ok(resub.closing.status === "submitted" && resub.closing.version === 2 && resub.closing.cashDifference === "0.00", "the operator corrects and sends again (version 2)");
    ok(resub.closing.revisions.length === 2 && resub.closing.revisions[0].snapshot.countedCash === "1850.00", "the first submission is kept as it was");
    const acc = await C.reviewClosing(F1, { businessId: BIZ, closingId: sub.closing.id, action: "accept" });
    ok(acc.closing.status === "accepted", "accepted");
    ok((await C.reviewClosing(F1, { businessId: BIZ, closingId: sub.closing.id, action: "accept" })).replayed === true, "accepting twice changes nothing");
    await rejects(() => T.transaction((t) => t.execute(sql`update daily_closings set counted_cash=1 where id=${sub.closing.id}`)), /cannot be edited/, "the database refuses to edit an accepted closing");
    await rejects(() => T.transaction((t) => t.execute(sql`delete from daily_closings where id=${sub.closing.id}`)), /cannot be deleted/, "and to delete it");
    await rejects(() => C.authorizeAdjustment(F1, { businessId: BIZ, closingId: sub.closing.id, comment: "ok then" }), /balanced/, "a balanced closing has nothing to adjust");
    // an adjustment on the over/short closing (first submission by O2 was balanced; use the overage)
    await C.reviewClosing(F1, { businessId: BIZ, closingId: over.closing.id, action: "accept" });
    await rejects(() => C.authorizeAdjustment(O1, { businessId: BIZ, closingId: over.closing.id, comment: "mine" }), /./, "an operator cannot authorize an adjustment");
    const j1 = await journalCount();
    const adj = await C.authorizeAdjustment(F1, { businessId: BIZ, closingId: over.closing.id, comment: "Customer overpaid, keep" });
    ok(adj.closing.adjustment.amount === "10.00" && (await journalCount()) === j1 + 1, "only an authorized adjustment posts to the books, once");
    const d = await rows(T, sql`select a.account_code c, l.debit_amount::float d, l.credit_amount::float k from journal_entry_lines l join chart_of_accounts a on a.id=l.account_id join journal_entries e on e.id=l.journal_entry_id where e.source_type='closing_adjustment' and e.source_id=${over.closing.id}`);
    ok(d.length === 2 && d.some((x) => x.c === "1050" && x.d === 10) && d.some((x) => x.c === "5300" && x.k === 10), "an overage is Dr 1050 / Cr 5300");
    ok((await C.authorizeAdjustment(F1, { businessId: BIZ, closingId: over.closing.id, comment: "again please" })).replayed === true && (await journalCount()) === j1 + 1, "authorizing twice does not post twice");

    console.log("6 handovers: balance and rules");
    const handover = (over2 = {}) => ({ businessId: BIZ, clientHandoverId: randomUUID(), receivingFounderId: F1.userId, amount: "1000.00", handoverAt: new Date().toISOString(), notes: null, submit: true, ...over2 });
    const b0 = (await H.cashBalances(O1, BIZ)).balances[0];
    ok(b0.cashCollected === "2200.00" && b0.outstanding === "2210.00" && b0.pendingConfirmation === "0.00", "cash collected counts only valid cash sales (2,000 + 200 late; the voided one is out), plus the authorized 10.00 overage adjustment");
    await rejects(() => H.saveHandover(O1, handover({ amount: "0" })), /above zero/, "amount must be above zero");
    await rejects(() => H.saveHandover(O1, handover({ amount: "-5" })), /amount/, "negative amounts are refused");
    await rejects(() => H.saveHandover(O1, handover({ amount: "9000.00" })), /at most 2210\.00/, "cannot hand over more than is held");
    await rejects(() => H.saveHandover(O1, handover({ receivingFounderId: O2.userId })), /choose one of the founders/, "the receiver must be a founder");
    await rejects(() => H.saveHandover(F1, handover()), /./, "a founder does not create operator handovers");
    const h1body = handover({ amount: "1500.00" });
    const h1 = await H.saveHandover(O1, h1body);
    ok(h1.handover.status === "submitted" && h1.handover.receivedAmount === null, "submitted, not confirmed");
    const bP = (await H.cashBalances(O1, BIZ)).balances[0];
    ok(bP.outstanding === "2210.00" && bP.pendingConfirmation === "1500.00", "a pending handover does not reduce what the operator still holds");
    ok((await H.saveHandover(O1, h1body)).replayed === true, "sending it again is a replay");
    await rejects(() => H.saveHandover(O1, { ...h1body, amount: "1400.00" }), /different details/, "same id, other amount is refused");
    await rejects(() => H.saveHandover(O1, handover({ amount: "1000.00" })), /at most 710\.00/, "what is already waiting for a founder cannot be handed over twice");
    ok((await count(T, sql`select count(*)::int n from notifications where link_id=${h1.handover.id} and recipient_user_id=${F1.userId}`)) === 1, "the receiving founder is notified once");
    await rejects(() => H.getHandover(O2, BIZ, h1.handover.id), /not found/i, "another operator cannot see it");

    console.log("7 handovers: confirmation");
    await rejects(() => H.confirmHandover(O1, { businessId: BIZ, handoverId: h1.handover.id, action: "confirm", receivedAmount: "1500.00" }), /./, "an operator cannot confirm");
    await rejects(() => H.confirmHandover(F2, { businessId: BIZ, handoverId: h1.handover.id, action: "confirm", receivedAmount: "1500.00" }), /only .* can confirm/, "only the founder named as receiver can confirm");
    await rejects(() => H.confirmHandover(F1, { businessId: BIZ, handoverId: h1.handover.id, action: "confirm", receivedAmount: "1200.00" }), /explaining the difference/, "a smaller amount needs a note");
    const j2 = await journalCount();
    const conf = await H.confirmHandover(F1, { businessId: BIZ, handoverId: h1.handover.id, action: "confirm", receivedAmount: "1200.00", note: "Counted 1,200 in front of him" });
    ok(conf.handover.status === "partially_confirmed" && conf.handover.difference === "-300.00" && conf.handover.unconfirmedAmount === "300.00", "declared 1,500, received 1,200, 300 stays unconfirmed");
    const je = await rows(T, sql`select a.account_code c, l.debit_amount::float d, l.credit_amount::float k from journal_entry_lines l join chart_of_accounts a on a.id=l.account_id join journal_entries e on e.id=l.journal_entry_id where e.source_type='cash_handover' and e.source_id=${h1.handover.id}`);
    ok((await journalCount()) === j2 + 1 && je.some((x) => x.c === "1000" && x.d === 1200) && je.some((x) => x.c === "1050" && x.k === 1200), "only the 1,200 received is posted: Dr 1000 / Cr 1050");
    ok((await H.confirmHandover(F1, { businessId: BIZ, handoverId: h1.handover.id, action: "confirm", receivedAmount: "1200.00", note: "again" })).replayed === true && (await journalCount()) === j2 + 1, "confirming again does not post again");
    await rejects(() => H.confirmHandover(F1, { businessId: BIZ, handoverId: h1.handover.id, action: "confirm", receivedAmount: "1500.00", note: "x" }), /different amount/, "a confirmed amount cannot be changed");
    const bC = (await H.cashBalances(F1, BIZ)).balances.find((x) => x.operatorName === "IT Operator One");
    ok(bC.outstanding === "1010.00" && bC.confirmedReceived === "1200.00" && bC.pendingConfirmation === "0.00" && bC.unresolvedShortfall === "300.00", "outstanding = 2,210 - 1,200 confirmed = 1,010; the 300 shortfall stays visible");
    const h2 = await H.saveHandover(O1, handover({ amount: "100.00" }));
    const ds = await H.confirmHandover(F1, { businessId: BIZ, handoverId: h2.handover.id, action: "dispute", note: "Envelope was empty" });
    ok(ds.handover.status === "disputed", "a founder can report a problem");
    ok((await H.cashBalances(F1, BIZ)).balances.find((x) => x.operatorName === "IT Operator One").disputed === "100.00", "a disputed amount stays visible");
    const h3 = await H.saveHandover(O1, handover({ amount: "50.00" }));
    const cx = await H.cancelHandover(O1, { businessId: BIZ, handoverId: h3.handover.id, reason: "Gave it later" });
    ok(cx.handover.status === "cancelled" && cx.handover.declaredAmount === "50.00", "cancelled, with the original amount kept");
    await rejects(() => H.cancelHandover(O1, { businessId: BIZ, handoverId: h1.handover.id, reason: "undo" }), /can no longer be cancelled/, "a confirmed handover cannot be cancelled");
    await rejects(() => T.transaction((t) => t.execute(sql`update cash_handovers set received_amount=99 where id=${h1.handover.id}`)), /cannot be changed/, "the database refuses to change a confirmation");
    await rejects(() => T.transaction((t) => t.execute(sql`update cash_handovers set confirmed_by_user_id=operator_user_id where id=${h2.handover.id}`)), /./, "the database refuses a self-confirmation");
    const ev = (await H.getHandover(F1, BIZ, h1.handover.id)).handover.events.map((e) => e.action);
    ok(ev.includes("submitted") && ev.includes("confirmed"), "the audit history has every step");
    ok((await H.listHandovers(O2, { businessId: BIZ })).handovers.length === 0, "an operator's list contains only their own handovers");
    ok((await H.listHandovers(F1, { businessId: BIZ, status: "disputed" })).handovers.length === 1, "founders filter all handovers");
    const rep = await H.handoverReport(F1, { businessId: BIZ, from: TODAY, to: TODAY });
    ok(rep.confirmedReceived === "1200.00" && rep.shortages === "300.00", "the handover report agrees with the records");

    console.log("8 rollback of a failed confirmation");
    const h4 = await H.saveHandover(O1, handover({ amount: "100.00", clientHandoverId: randomUUID() })).catch(() => null);
    const jBefore = await journalCount();
    await rejects(() => H.confirmHandover(F1, { businessId: BIZ, handoverId: randomUUID(), action: "confirm", receivedAmount: "10.00" }), /not found/i, "an unknown handover is refused");
    ok((await journalCount()) === jBefore && h4 !== undefined, "a refused confirmation posts nothing");

    console.log("9 reports");
    const f = { businessId: BIZ, from: shift(TODAY, -1), to: TODAY };
    const sr = await R.salesReport(F1, f);
    ok(sr.totals.voidedCount === 1 && sr.totals.voidedSales === "300.00", "the sales report shows voids apart from revenue");
    ok(sr.totals.returns === null && sr.totals.discounts === null, "returns and discounts are reported as not recorded, not as zero");
    const sumDaily = sr.daily.reduce((a, x) => a + Number(x.total), 0);
    ok(Math.abs(sumDaily - Number(sr.totals.grossSales)) < 0.005, "the day by day table adds up to the total");
    const own = await R.salesReport(O1, { ...f, operatorId: O2.userId });
    ok(own.scope === "mine" && Number(own.totals.grossSales) === 3500 + 200, "an operator always gets only their own sales, whatever filter is sent");
    await rejects(() => R.productionReport(O1, f), /Forbidden/, "operators cannot open production reports");
    await rejects(() => R.financeReport(O1, f), /Forbidden/, "nor financial reports");
    await rejects(() => R.operatorReport(O1, f), /Forbidden/, "nor other operators' performance");
    await rejects(() => R.salesReport(STRANGER, f), /./, "strangers get nothing");
    await rejects(() => R.salesReport(F1, { ...f, from: "2026-13-40" }), /valid date/, "bad dates are refused");
    const pr = await R.productReport(F1, f);
    const mine = pr.products.find((p) => p.product === "ITCASH");
    ok(mine && mine.quantitySold === "41.000" && mine.voidedQuantity === "3.000", "product quantities exclude the voided sale");
    const fin = await R.financeReport(F1, f);
    ok(typeof fin.grossProfitComplete === "boolean" && (fin.grossProfitComplete || fin.grossProfit === null), "profit is only shown when every cost is known");
    const ca = await R.cashReport(F1, f);
    ok(ca.confirmedReceived === "1200.00" && ca.outstandingNow.length > 0, "the cash report matches the handover records");
    const csv = await R.exportReport(F1, "sales", f);
    ok(csv.body.includes(sr.totals.grossSales) && csv.body.includes("Africa/Addis_Ababa") && csv.fileName.endsWith(".csv"), "the export carries the same totals, period and notes");
    await rejects(() => R.exportReport(O1, "finance", f), /Forbidden/, "exports are refused where the screen would be");
    const dash = await R.dashboardReport(F1, f);
    ok(dash.kpis.completedSales === sr.totals.transactions, "the dashboard and the sales report agree");
    const inv = await R.inventoryReport(F1, { ...f, limit: 5 });
    ok(inv.movements.length <= 5, "movement lists are paginated");

    throw new Error("ROLLBACK_TEST");
  });
} catch (e) {
  if (e.message !== "ROLLBACK_TEST") { console.log("ERROR", e.stack || e.message); fail++; }
}
const [left] = await realTx(async (T) => Array.from(await T.execute(sql`select (select count(*) from daily_closings)::int c,(select count(*) from cash_handovers)::int h,(select count(*) from inventory_items where name like 'ITCASH%')::int i`)));
console.log("after rollback:", JSON.stringify(left));
console.log(`PASS ${pass} FAIL ${fail}`);
process.exit(fail || left.c || left.h || left.i ? 1 : 0);

function shift(iso, days) {
  const d = new Date(`${iso}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}
async function count(T, q) {
  return Number((Array.from(await T.execute(q)))[0].n);
}
