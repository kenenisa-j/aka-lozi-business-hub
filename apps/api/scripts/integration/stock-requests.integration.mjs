// Stock Request Management integration test.
// Runs the real service code against the development database inside ONE transaction
// that is always rolled back, so nothing is left behind.
// Run: npm run test:integration
import { randomUUID } from "node:crypto";

const { sql } = await import("drizzle-orm");
const { db } = await import("@/db");
const SR = await import("@/lib/stock-requests/stock-requests");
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

    const partners = await rows(T, sql`select user_id from business_members where business_id=${BIZ} and role='partner' and status='active' order by user_id limit 2`);
    if (partners.length < 2) throw new Error("need two founders for the test");
    const founder = partners[0];
    const spare = await rows(T, sql`select id from profiles where id not in (select user_id from business_members where business_id=${BIZ}) limit 1`);
    if (!spare.length) throw new Error("no spare profile for a temporary member");
    const F = { userId: founder.user_id, requestId: "t" };
    const addMember = async (userId, role, name) => {
      await T.execute(sql`set local session_replication_role = replica`);
      await T.execute(sql`insert into profiles(id, full_name) values (${userId}, ${name}) on conflict (id) do update set full_name = ${name}`);
      await T.execute(sql`delete from business_members where business_id=${BIZ} and user_id=${userId}`);
      await T.execute(sql`insert into business_members(business_id,user_id,role,status) values (${BIZ},${userId},${role}::member_role,'active')`);
      await T.execute(sql`set local session_replication_role = origin`);
    };
    const O1 = { userId: spare[0].id, requestId: "t" };
    const O2 = { userId: partners[1].user_id, requestId: "t" }; // a second founder, turned into an operator inside this rolled-back test
    const MGR = { userId: randomUUID(), requestId: "t" };
    const STRANGER = { userId: randomUUID(), requestId: "t" };
    await addMember(O1.userId, "sales_operator", "IT Operator One");
    await addMember(O2.userId, "sales_operator", "IT Operator Two");
    await addMember(MGR.userId, "manager", "IT Manager");

    const item = async (name, category, unit) => {
      const [r] = await rows(T, sql`insert into inventory_items(business_id,item_code,name,category,base_unit) values (${BIZ},${"T-" + randomUUID().slice(0, 8)},${name},${category},${unit}) returning id`);
      return r.id;
    };
    const stockIn = (itemId, qty, cost) =>
      T.execute(sql`insert into inventory_stock_movements(business_id,inventory_item_id,source_type,source_id,movement_type,quantity_delta,unit,total_cost,balance_after,idempotency_key,created_by_user_id) select ${BIZ},${itemId},'opening_stock',${randomUUID()},'opening_stock',${qty},base_unit,${cost},${qty},${"it-" + randomUUID()},${F.userId} from inventory_items where id=${itemId}`);
    const stock = async (itemId) => Number((await rows(T, sql`select coalesce(sum(quantity_delta),0)::float s from inventory_stock_movements where inventory_item_id=${itemId}`))[0].s);
    const count = async (q) => Number((await rows(T, q))[0].n);
    const allMovements = () => count(sql`select count(*)::int n from inventory_stock_movements`);

    const peanuts = await item("ITpeanuts", "peanuts", "kg");
    const sugar = await item("ITsugar", "other_raw_materials", "kg");
    const jars = await item("ITjars", "jars_and_lids", "pcs");
    await stockIn(peanuts, 30, "3000.00");
    await stockIn(sugar, 2, null);
    await stockIn(jars, 3, "30.00");
    const fin = await P.createSellableProduct(F, { businessId: BIZ, name: "ITPB", sizeLabel: "250g", price: "100.00" });
    await stockIn(fin.inventoryItemId, 8, "400.00");

    const draft = (over = {}) => ({
      businessId: BIZ,
      clientRequestId: randomUUID(),
      requestDate: TODAY,
      priority: "normal",
      reason: "Need more for next week",
      notes: null,
      submit: false,
      items: [{ inventoryItemId: peanuts, quantity: "20", unit: "kg" }],
      ...over,
    });
    const submit = (over = {}) => draft({ submit: true, ...over });
    const reqItem = (view, name) => view.items.find((i) => i.name === name);

    console.log("1 creating requests");
    const m0 = await allMovements();
    const d1 = await SR.saveRequest(O1, draft());
    ok(d1.request.status === "draft" && d1.request.requestRef.startsWith("SR-"), "operator saves a draft with a generated request number");
    const d1b = await SR.saveRequest(O1, draft({ clientRequestId: d1.request.clientRequestId, reason: "Changed my mind", items: [{ inventoryItemId: peanuts, quantity: "25", unit: "kg" }] }));
    ok(d1b.request.id === d1.request.id && reqItem(d1b.request, "ITpeanuts").requested === "25.000", "saving the same draft id again updates it, not a second request");
    ok(await count(sql`select count(*)::int n from stock_requests where client_request_id=${d1.request.clientRequestId}`) === 1, "only one row exists");
    const multi = await SR.saveRequest(O1, submit({
      items: [
        { inventoryItemId: peanuts, quantity: "20", unit: "kg" },
        { inventoryItemId: jars, quantity: "50", unit: "pcs" },
        { inventoryItemId: fin.inventoryItemId, quantity: "4", unit: "jar" },
      ],
    }));
    ok(multi.request.status === "pending" && multi.request.items.length === 3, "several items in one request, submitted");
    ok(multi.request.items.some((i) => i.category === "finished_products") && multi.request.items.some((i) => i.category === "peanuts"), "raw materials, packaging and finished products can be requested");
    ok((await allMovements()) === m0, "creating and submitting requests moves no stock");
    const subDraft = await SR.saveRequest(O1, submit({ clientRequestId: d1.request.clientRequestId, reason: "Changed my mind", items: [{ inventoryItemId: peanuts, quantity: "25", unit: "kg" }] }));
    ok(subDraft.request.status === "pending" && subDraft.request.id === d1.request.id, "a saved draft can be submitted later");
    const again = await SR.saveRequest(O1, submit({ clientRequestId: multi.request.clientRequestId, items: [{ inventoryItemId: peanuts, quantity: "20", unit: "kg" }, { inventoryItemId: jars, quantity: "50", unit: "pcs" }, { inventoryItemId: fin.inventoryItemId, quantity: "4", unit: "jar" }] }));
    ok(again.replayed === true && again.request.id === multi.request.id, "sending the same request again is a replay");
    await rejects(() => SR.saveRequest(O1, submit({ clientRequestId: multi.request.clientRequestId })), /already sent with different details/, "same id with other content is refused");
    const founderNotes = await count(sql`select count(*)::int n from notifications where link_type='stock_request' and link_id=${multi.request.id} and recipient_user_id=${F.userId}`);
    ok(founderNotes === 1, "founders are told once, even after a retry");

    console.log("2 invalid input");
    for (const [label, over, re] of [
      ["zero quantity", { items: [{ inventoryItemId: peanuts, quantity: "0", unit: "kg" }] }, /above zero/],
      ["negative quantity", { items: [{ inventoryItemId: peanuts, quantity: "-3", unit: "kg" }] }, /number/],
      ["text quantity", { items: [{ inventoryItemId: peanuts, quantity: "abc", unit: "kg" }] }, /number/],
      ["four decimals", { items: [{ inventoryItemId: peanuts, quantity: "1.2345", unit: "kg" }] }, /number/],
      ["no items", { items: [] }, /at least one item/],
      ["same item twice", { items: [{ inventoryItemId: peanuts, quantity: "1", unit: "kg" }, { inventoryItemId: peanuts, quantity: "2", unit: "kg" }] }, /listed twice/],
      ["wrong unit", { items: [{ inventoryItemId: peanuts, quantity: "1", unit: "g" }] }, /counted in kg/],
      ["unknown item", { items: [{ inventoryItemId: randomUUID(), quantity: "1", unit: "kg" }] }, /does not exist/],
      ["future date", { requestDate: "2999-01-01" }, /future/],
      ["no reason", { reason: " " }, /why/],
    ]) await rejects(() => SR.saveRequest(O1, submit(over)), re, `refused: ${label}`);

    console.log("3 who may do what");
    await rejects(() => SR.saveRequest({ userId: F.userId, requestId: "t" }, draft()), /./, "a founder does not create operator requests");
    await rejects(() => SR.saveRequest(STRANGER, draft()), /./, "someone outside the business is refused");
    await rejects(() => SR.decideRequest(O1, { businessId: BIZ, requestId: multi.request.id, intent: "approve" }), /./, "an operator cannot approve");
    await rejects(() => SR.fulfillRequest(O1, { businessId: BIZ, requestId: multi.request.id, clientFulfillmentId: randomUUID(), fulfilledOn: TODAY, lines: [{ requestItemId: multi.request.items[0].id, quantity: "1" }] }), /./, "an operator cannot issue stock");
    await rejects(() => SR.decideRequest(MGR, { businessId: BIZ, requestId: multi.request.id, intent: "approve" }), /./, "a manager without the right cannot approve");
    await rejects(() => SR.listRequests(STRANGER, { businessId: BIZ }), /./, "a stranger cannot list");
    const items = await SR.listRequestableItems(O1, BIZ);
    ok(items.items.some((i) => i.id === peanuts && i.unit === "kg") && !("stock" in items.items[0]), "operators can pick items, without stock levels");

    console.log("4 privacy between operators");
    const o2Draft = await SR.saveRequest(O2, submit({ items: [{ inventoryItemId: sugar, quantity: "1", unit: "kg" }], reason: "Sugar is finished" }));
    const o1List = await SR.listRequests(O1, { businessId: BIZ });
    ok(o1List.requests.length === 2 && o1List.requests.every((r) => r.requesterName === "IT Operator One"), "operator one sees only their own requests");
    await rejects(() => SR.getRequest(O1, BIZ, o2Draft.request.id), /not found/i, "operator one cannot open operator two's request");
    await rejects(() => SR.cancelRequest(O1, { businessId: BIZ, requestId: o2Draft.request.id, reason: "not yours" }), /not found/i, "operator one cannot cancel it");
    const o1Hist = await SR.requestHistory(O1, { businessId: BIZ });
    ok(o1Hist.events.every((e) => e.requesterName === "IT Operator One"), "history is limited to their own requests too");
    const sum1 = await SR.requestSummary(O1, BIZ);
    ok(sum1.scope === "mine" && sum1.counts.pending === 2, "operator summary counts only their own");

    console.log("5 founder view");
    const all = await SR.listRequests(F, { businessId: BIZ });
    ok(all.requests.length >= 3 && all.requests.some((r) => r.requesterName === "IT Operator Two"), "founder sees every operator's requests");
    ok((await SR.listRequests(F, { businessId: BIZ, status: "pending", q: multi.request.requestRef })).requests.length === 1, "filter by status and search by request number");
    ok((await SR.listRequests(F, { businessId: BIZ, q: "operator two" })).requests.length === 1, "search by requester");
    const draftOnly = await SR.saveRequest(O1, draft());
    ok(!(await SR.listRequests(F, { businessId: BIZ })).requests.some((r) => r.id === draftOnly.request.id), "an operator's private draft is not shown to founders");
    ok((await SR.requestSummary(F, BIZ)).scope === "business", "founder summary is business-wide");

    console.log("6 rejection");
    await rejects(() => SR.decideRequest(F, { businessId: BIZ, requestId: o2Draft.request.id, intent: "reject" }), /needs a reason/, "a rejection needs a reason");
    const peaBefore = await stock(peanuts);
    const rej = await SR.decideRequest(F, { businessId: BIZ, requestId: o2Draft.request.id, intent: "reject", comment: "We have no sugar to spare" });
    ok(rej.request.status === "rejected" && rej.request.decision.comment === "We have no sugar to spare", "rejected with the reason recorded");
    ok(rej.request.items[0].requested === "1.000" && rej.request.items[0].approved === "0.000", "original request kept, nothing approved");
    await rejects(() => SR.fulfillRequest(F, { businessId: BIZ, requestId: o2Draft.request.id, clientFulfillmentId: randomUUID(), fulfilledOn: TODAY, lines: [{ requestItemId: rej.request.items[0].id, quantity: "1" }] }), /./, "a rejected request cannot be fulfilled");
    await rejects(() => SR.decideRequest(F, { businessId: BIZ, requestId: o2Draft.request.id, intent: "approve" }), /already rejected/, "a decided request cannot be decided again");
    ok((await count(sql`select count(*)::int n from notifications where link_id=${o2Draft.request.id} and recipient_user_id=${O2.userId}`)) === 1, "the operator is told about the rejection");

    console.log("7 approval and partial approval");
    const pea = multi.request.items.find((i) => i.name === "ITpeanuts");
    const jar = multi.request.items.find((i) => i.name === "ITjars");
    const prod = multi.request.items.find((i) => i.name.startsWith("ITPB"));
    await rejects(() => SR.decideRequest(F, { businessId: BIZ, requestId: multi.request.id, intent: "approve", lines: [{ requestItemId: pea.id, approvedQuantity: "21" }] }), /more than was requested/, "cannot approve more than requested");
    await rejects(() => SR.decideRequest(F, { businessId: BIZ, requestId: multi.request.id, intent: "approve", lines: [{ requestItemId: pea.id, approvedQuantity: "15" }] }), /why part/, "a partial approval needs a comment");
    await rejects(() => SR.decideRequest(F, { businessId: BIZ, requestId: multi.request.id, intent: "approve", comment: "no", lines: [{ requestItemId: pea.id, approvedQuantity: "0" }] }), /Reject the request/, "approving nothing is refused");
    const m1 = await allMovements();
    const part = await SR.decideRequest(F, {
      businessId: BIZ, requestId: multi.request.id, intent: "approve", comment: "Keeping some for ourselves",
      lines: [{ requestItemId: pea.id, approvedQuantity: "15" }, { requestItemId: jar.id, approvedQuantity: "50" }, { requestItemId: prod.id, approvedQuantity: "4" }],
    });
    ok(part.request.status === "partially_approved" && part.request.stage === "awaiting_fulfillment", "partly approved and awaiting fulfillment");
    const p1 = reqItem(part.request, "ITpeanuts");
    ok(p1.requested === "20.000" && p1.approved === "15.000" && p1.notApproved === "5.000" && p1.issued === "0.000", "requested 20, approved 15, unapproved 5, issued 0");
    ok(part.request.decision.decidedByName.length > 0 && part.request.decision.decidedAt, "who decided and when are recorded");
    ok((await allMovements()) === m1 && (await stock(peanuts)) === peaBefore, "approving does not change stock");
    await rejects(() => SR.cancelRequest(O1, { businessId: BIZ, requestId: multi.request.id, reason: "too late" }), /can no longer be cancelled/, "an operator cannot cancel after approval");
    const same = await SR.decideRequest(F, {
      businessId: BIZ, requestId: multi.request.id, intent: "approve", comment: "Keeping some for ourselves",
      lines: [{ requestItemId: pea.id, approvedQuantity: "15" }, { requestItemId: jar.id, approvedQuantity: "50" }, { requestItemId: prod.id, approvedQuantity: "4" }],
    });
    ok(same.replayed === true, "the same decision sent again is a replay");

    // approving your own request is refused even for someone with the right
    const selfReq = await SR.saveRequest(O1, submit({ items: [{ inventoryItemId: sugar, quantity: "1", unit: "kg" }] }));
    await T.execute(sql`set local session_replication_role = replica`);
    await T.execute(sql`update stock_requests set requester_user_id=${F.userId} where id=${selfReq.request.id}`);
    await T.execute(sql`set local session_replication_role = origin`);
    await rejects(() => SR.decideRequest(F, { businessId: BIZ, requestId: selfReq.request.id, intent: "approve" }), /your own request/, "nobody can decide their own request");

    console.log("8 fulfillment");
    const fid = randomUUID();
    const f1 = await SR.fulfillRequest(F, { businessId: BIZ, requestId: multi.request.id, clientFulfillmentId: fid, fulfilledOn: TODAY, notes: "first load", lines: [{ requestItemId: pea.id, quantity: "10" }] });
    const q1 = reqItem(f1.request, "ITpeanuts");
    ok(f1.request.status === "partially_fulfilled", "partly fulfilled");
    ok(q1.requested === "20.000" && q1.approved === "15.000" && q1.issued === "10.000" && q1.outstanding === "5.000" && q1.notApproved === "5.000", "20 requested, 15 approved, 10 issued, 5 outstanding, 5 unapproved");
    ok((await stock(peanuts)) === peaBefore - 10, "stock fell by exactly 10, not 15 or 20");
    const mv = await rows(T, sql`select source_type, movement_type, quantity_delta::float q, reference, reason, source_id from inventory_stock_movements where inventory_item_id=${peanuts} and source_type='stock_issue'`);
    ok(mv.length === 1 && mv[0].q === -10 && mv[0].reference === multi.request.requestRef, "one movement, negative, pointing at the request");
    ok((await count(sql`select count(*)::int n from stock_request_fulfillment_items fi join inventory_stock_movements m on m.id=fi.movement_id where fi.fulfillment_id=${f1.request.fulfillments[0].id} and m.source_id=fi.id`)) === 1, "the movement and the fulfillment line point at each other");
    ok(f1.request.fulfillments[0].issuedByName.length > 0 && f1.request.fulfillments[0].receivedByName === "IT Operator One", "who issued and who received are recorded");
    const dup = await SR.fulfillRequest(F, { businessId: BIZ, requestId: multi.request.id, clientFulfillmentId: fid, fulfilledOn: TODAY, notes: "first load", lines: [{ requestItemId: pea.id, quantity: "10" }] });
    ok(dup.replayed === true && (await stock(peanuts)) === peaBefore - 10, "sending the same issue again changes nothing");
    await rejects(() => SR.fulfillRequest(F, { businessId: BIZ, requestId: multi.request.id, clientFulfillmentId: fid, fulfilledOn: TODAY, notes: "first load", lines: [{ requestItemId: pea.id, quantity: "11" }] }), /different details/, "the same issue id with other numbers is refused");
    await rejects(() => SR.fulfillRequest(F, { businessId: BIZ, requestId: multi.request.id, clientFulfillmentId: randomUUID(), fulfilledOn: TODAY, lines: [{ requestItemId: pea.id, quantity: "6" }] }), /only 5\.000 of ITpeanuts/, "cannot issue more than the approved outstanding amount");
    await rejects(() => SR.fulfillRequest(MGR, { businessId: BIZ, requestId: multi.request.id, clientFulfillmentId: randomUUID(), fulfilledOn: TODAY, lines: [{ requestItemId: pea.id, quantity: "1" }] }), /./, "a manager without the right cannot issue");
    await rejects(() => SR.fulfillRequest(F, { businessId: BIZ, requestId: multi.request.id, clientFulfillmentId: randomUUID(), fulfilledOn: TODAY, lines: [{ requestItemId: pea.id, quantity: "0" }] }), /above zero/, "zero issued is refused");

    console.log("9 stock shortage and rollback");
    const before = await allMovements();
    const jarBefore = await stock(jars);
    await rejects(
      () => SR.fulfillRequest(F, { businessId: BIZ, requestId: multi.request.id, clientFulfillmentId: randomUUID(), fulfilledOn: TODAY, lines: [{ requestItemId: pea.id, quantity: "5" }, { requestItemId: jar.id, quantity: "50" }] }),
      /not enough ITjars\. 3\.000 pcs in stock, 50\.000 to issue/, "refused when stock is short",
    );
    ok((await allMovements()) === before && (await stock(peanuts)) === peaBefore - 10 && (await stock(jars)) === jarBefore, "nothing was issued, not even the line that had enough stock");
    ok((await count(sql`select count(*)::int n from stock_request_fulfillments where request_id=${multi.request.id}`)) === 1, "no half-recorded fulfillment");

    console.log("10 finishing the request");
    await T.execute(sql`insert into inventory_stock_movements(business_id,inventory_item_id,source_type,source_id,movement_type,quantity_delta,unit,total_cost,balance_after,idempotency_key,created_by_user_id) select ${BIZ},${jars},'stock_adjustment',${randomUUID()},'adjustment_increase',100,base_unit,1000,103,${"it-" + randomUUID()},${F.userId} from inventory_items where id=${jars}`);
    const f2 = await SR.fulfillRequest(F, { businessId: BIZ, requestId: multi.request.id, clientFulfillmentId: randomUUID(), fulfilledOn: TODAY, lines: [{ requestItemId: pea.id, quantity: "5" }, { requestItemId: jar.id, quantity: "50" }] });
    ok(f2.request.status === "partially_fulfilled", "still open while the finished product line is not issued");
    const f3 = await SR.fulfillRequest(F, { businessId: BIZ, requestId: multi.request.id, clientFulfillmentId: randomUUID(), fulfilledOn: TODAY, receivedByName: "Helper Hana", lines: [{ requestItemId: prod.id, quantity: "4" }] });
    ok(f3.request.status === "fulfilled" && f3.request.fulfillments.length === 3, "fulfilled once every approved quantity is issued");
    ok(f3.request.fulfillments[2].receivedByName === "Helper Hana", "the receiver can be someone else");
    ok((await stock(fin.inventoryItemId)) === 4, "finished product stock fell by what was issued");
    await rejects(() => SR.fulfillRequest(F, { businessId: BIZ, requestId: multi.request.id, clientFulfillmentId: randomUUID(), fulfilledOn: TODAY, lines: [{ requestItemId: pea.id, quantity: "1" }] }), /already issued|only 0/, "a fulfilled request cannot be fulfilled again");
    const costed = await rows(T, sql`select total_cost::float c from inventory_stock_movements where inventory_item_id=${peanuts} and source_type='stock_issue' order by created_at limit 1`);
    ok(costed[0].c === 1000, "the cost of what left is the recorded average cost (10 kg at 100.00 per kg)");

    console.log("11 recipient confirmation");
    const fl = f3.request.fulfillments;
    await rejects(() => SR.confirmReceipt(O2, { businessId: BIZ, requestId: multi.request.id, fulfillmentId: fl[0].id }), /not found/i, "another operator cannot confirm");
    await rejects(() => SR.confirmReceipt(F, { businessId: BIZ, requestId: multi.request.id, fulfillmentId: fl[0].id }), /./, "a founder cannot confirm on the operator's behalf");
    const c1 = await SR.confirmReceipt(O1, { businessId: BIZ, requestId: multi.request.id, fulfillmentId: fl[0].id, note: "All here" });
    ok(c1.request.fulfillments[0].confirmedAt && c1.request.awaitingConfirmation === 2, "the requester confirms what they received");
    ok((await SR.confirmReceipt(O1, { businessId: BIZ, requestId: multi.request.id, fulfillmentId: fl[0].id })).replayed === true, "confirming twice changes nothing");
    ok((await SR.requestSummary(O1, BIZ)).counts.awaitingConfirmation === 1, "the dashboard counts requests waiting for confirmation");

    console.log("12 cancellation");
    const c = await SR.saveRequest(O1, submit({ items: [{ inventoryItemId: sugar, quantity: "1", unit: "kg" }] }));
    await rejects(() => SR.cancelRequest(O1, { businessId: BIZ, requestId: c.request.id, reason: "" }), /why/, "a cancellation needs a reason");
    const cx = await SR.cancelRequest(O1, { businessId: BIZ, requestId: c.request.id, reason: "No longer needed" });
    ok(cx.request.status === "cancelled" && cx.request.cancellation.reason === "No longer needed" && cx.request.items.length === 1, "cancelled, with the reason and the original items kept");
    ok((await SR.cancelRequest(O1, { businessId: BIZ, requestId: c.request.id, reason: "No longer needed" })).replayed === true, "cancelling twice changes nothing");
    await rejects(() => SR.decideRequest(F, { businessId: BIZ, requestId: c.request.id, intent: "approve" }), /already cancelled/, "a cancelled request cannot be approved");
    await rejects(() => SR.cancelRequest(O1, { businessId: BIZ, requestId: multi.request.id, reason: "undo" }), /can no longer be cancelled/, "a fulfilled request cannot be cancelled");
    ok((await count(sql`select count(*)::int n from notifications where link_id=${c.request.id} and recipient_user_id=${F.userId}`)) === 2, "founders hear about the new request and its cancellation");
    const ap = await SR.saveRequest(O1, submit({ items: [{ inventoryItemId: sugar, quantity: "1", unit: "kg" }] }));
    await SR.decideRequest(F, { businessId: BIZ, requestId: ap.request.id, intent: "approve" });
    const fx = await SR.cancelRequest(F, { businessId: BIZ, requestId: ap.request.id, reason: "Out of stock for weeks" });
    ok(fx.request.status === "cancelled", "a founder can cancel an approved request nothing was issued for");

    console.log("13 history and audit");
    const view = (await SR.getRequest(F, BIZ, multi.request.id)).request;
    const kinds = view.events.map((e) => e.label);
    ok(kinds.includes("Submitted") && kinds.includes("Partly approved") && kinds.filter((k) => k === "Supplies issued").length === 3 && kinds.includes("Receipt confirmed"), "every step is in the request audit history");
    const hist = await SR.requestHistory(F, { businessId: BIZ, kind: "fulfilled" });
    ok(hist.events.length >= 3 && hist.events.every((e) => e.action === "fulfilled"), "history can be filtered by kind");
    ok((await SR.requestHistory(F, { businessId: BIZ, q: "operator two" })).events.every((e) => e.requesterName === "IT Operator Two"), "history can be searched");
    await rejects(() => SR.requestHistory(F, { businessId: BIZ, kind: "nonsense" }), /unknown/, "unknown filters are refused");

    console.log("14 the database itself refuses");
    const dbRej = (q, re, m) => rejects(() => T.transaction((t) => t.execute(q)), re, m);
    await dbRej(sql`update stock_request_items set approved_quantity=20 where id=${pea.id}`, /already decided/, "an approved quantity cannot be changed");
    await dbRej(sql`delete from stock_requests where id=${multi.request.id}`, /cannot be deleted/, "a request cannot be deleted");
    await dbRej(sql`update stock_requests set reason='edited later' where id=${multi.request.id}`, /cannot be edited/, "a submitted request cannot be edited");
    await dbRej(sql`update stock_requests set status='pending' where id=${multi.request.id}`, /cannot (change|go)/, "a fulfilled request cannot go back");
    await dbRej(sql`update stock_request_decisions set comment='x' where request_id=${multi.request.id}`, /cannot be changed or deleted/, "a decision cannot be edited");
    await dbRej(sql`update stock_request_fulfillment_items set quantity=1 where fulfillment_id=${fl[0].id}`, /cannot be changed or deleted/, "an issue line cannot be edited");
    await dbRej(sql`delete from stock_request_fulfillments where id=${fl[0].id}`, /cannot be deleted/, "a fulfillment cannot be deleted");
    await dbRej(sql`update stock_request_fulfillments set confirmation_note='changed' where id=${fl[0].id}`, /cannot be changed/, "a confirmation cannot be edited");
    await dbRej(sql`update stock_request_fulfillments set received_by_name='Someone else' where id=${fl[1].id}`, /cannot be edited/, "the recipient on an issue cannot be edited");
    // direct insert beyond the approval is stopped by the database even if the code were wrong
    await dbRej(sql`insert into stock_request_fulfillment_items(business_id,fulfillment_id,request_item_id,inventory_item_id,quantity,unit,movement_id) select ${BIZ},${fl[0].id},${pea.id},${peanuts},1,'kg',id from inventory_stock_movements where inventory_item_id=${peanuts} limit 1`, /./, "stock cannot be issued beyond the approved quantity");
    await dbRej(sql`insert into inventory_stock_movements(business_id,inventory_item_id,source_type,source_id,movement_type,quantity_delta,unit,balance_after,idempotency_key,created_by_user_id) select ${BIZ},${peanuts},'stock_issue',${randomUUID()},'stock_issue',5,base_unit,0,${"it-" + randomUUID()},${F.userId} from inventory_items where id=${peanuts}`, /issue_direction/, "an issue can never add stock");

    console.log("15 the ledger is untouched");
    ok((await count(sql`select count(*)::int n from journal_entries where description like '%Stock request%' or source_type like 'stock_request%'`)) === 0, "stock requests post no journal entries");
    throw new Error("ROLLBACK_TEST");
  });
} catch (e) {
  if (e.message !== "ROLLBACK_TEST") { console.log("ERROR", e.stack || e.message); fail++; }
}
const [left] = await realTx(async (T) => Array.from(await T.execute(sql`select (select count(*) from stock_requests)::int r,(select count(*) from inventory_items where name like 'IT%')::int i,(select count(*) from profiles where full_name like 'IT %')::int p`)));
console.log("after rollback:", JSON.stringify(left));
console.log(`PASS ${pass} FAIL ${fail}`);
process.exit(fail || left.r || left.i || left.p ? 1 : 0);
