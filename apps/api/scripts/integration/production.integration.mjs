// Production Management integration test.
// Runs the real service code against the development database inside ONE transaction
// that is always rolled back, so nothing is left behind.
// Run: npm run test:integration
import { randomUUID } from "node:crypto";

const { sql } = await import("drizzle-orm");
const { db } = await import("@/db");
const PR = await import("@/lib/production/production");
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

    const [founder] = await rows(T, sql`select user_id from business_members where business_id=${BIZ} and role='partner' and status='active' limit 1`);
    const spare = await rows(T, sql`select id from profiles where id not in (select user_id from business_members where business_id=${BIZ}) limit 1`);
    if (!spare.length) throw new Error("no spare profile for a temporary member");
    const F = { userId: founder.user_id, requestId: "t" };
    const M = { userId: spare[0].id, requestId: "t" };
    const setRole = async (role) => {
      await T.execute(sql`set local session_replication_role = replica`);
      await T.execute(sql`delete from business_members where business_id=${BIZ} and user_id=${M.userId}`);
      await T.execute(sql`insert into business_members(business_id,user_id,role,status) values (${BIZ},${M.userId},${role}::member_role,'active')`);
      await T.execute(sql`set local session_replication_role = origin`);
    };
    await setRole("manager");

    // ---- fixtures: items and products, stock from opening movements
    const item = async (name, category, unit) => {
      const [r] = await rows(T, sql`insert into inventory_items(business_id,item_code,name,category,base_unit) values (${BIZ},${"T-" + randomUUID().slice(0, 8)},${name},${category},${unit}) returning id`);
      return r.id;
    };
    const stockIn = (itemId, qty, cost, type = "opening_stock", src = "opening_stock") =>
      T.execute(sql`insert into inventory_stock_movements(business_id,inventory_item_id,source_type,source_id,movement_type,quantity_delta,unit,total_cost,balance_after,idempotency_key,created_by_user_id) select ${BIZ},${itemId},${src},${randomUUID()},${type},${qty},base_unit,${cost},${qty},${"it-" + randomUUID()},${F.userId} from inventory_items where id=${itemId}`);
    const stock = async (itemId) => Number((await rows(T, sql`select coalesce(sum(quantity_delta),0)::float s from inventory_stock_movements where inventory_item_id=${itemId}`))[0].s);
    const value = async (itemId) => Number((await rows(T, sql`select coalesce(sum(case when quantity_delta>0 then total_cost else -total_cost end),0)::float v from inventory_stock_movements where inventory_item_id=${itemId}`))[0].v);

    const peanuts = await item("ITpeanuts", "peanuts", "kg");
    const sugar = await item("ITsugar", "other_raw_materials", "kg");
    const jars = await item("ITjars", "jars_and_lids", "pcs");
    const labels = await item("ITlabels", "labels", "pcs");
    await stockIn(peanuts, 10, "1000.00");
    await stockIn(sugar, 5, null); // no recorded cost
    await stockIn(jars, 20, "200.00");
    await stockIn(labels, 20, "40.00");
    const p250 = await P.createSellableProduct(F, { businessId: BIZ, name: "ITPB", sizeLabel: "250g", price: "100.00" });
    const p500 = await P.createSellableProduct(F, { businessId: BIZ, name: "ITPB", sizeLabel: "500g", price: "180.00" });
    const fin250 = p250.inventoryItemId, fin500 = p500.inventoryItemId;

    const base = (over = {}) => ({
      businessId: BIZ,
      clientBatchId: randomUUID(),
      productName: "Peanut butter",
      productionDate: TODAY,
      notes: "test",
      responsibleName: "Test Manager",
      complete: false,
      materials: [],
      outputs: [],
      losses: [],
      ...over,
    });
    const movesFor = (batchId) => rows(T, sql`select source_type, quantity_delta::float q, total_cost::text c, journal_entry_id from inventory_stock_movements m where m.source_id in (select id from production_materials where batch_id=${batchId} union select id from production_outputs where batch_id=${batchId} union select id from production_losses where batch_id=${batchId}) order by created_at`);
    const counts = async () => (await rows(T, sql`select (select count(*) from production_batches)::int b,(select count(*) from inventory_stock_movements)::int m,(select count(*) from journal_entries)::int j`))[0];

    console.log("1 draft does not touch stock");
    const before = await counts();
    const draftInput = base({ materials: [{ inventoryItemId: peanuts, quantity: "5" }], outputs: [{ productId: p250.productId, containers: "10", totalWeightKg: "2.5" }] });
    const d1 = await PR.saveBatch(M, draftInput);
    ok(d1.batch.status === "draft" && /^PB-\d{5}$/.test(d1.batch.batchNumber), "draft saved with a batch number");
    ok((await counts()).m === before.m, "no stock movement for a draft");
    const d2 = await PR.saveBatch(M, { ...draftInput, materials: [{ inventoryItemId: peanuts, quantity: "4" }, { inventoryItemId: jars, quantity: "10" }] });
    ok(d2.batch.id === d1.batch.id && d2.batch.materials.length === 2, "same id updates the draft (no second batch)");
    ok((await counts()).b === before.b + 1, "only one batch exists");

    console.log("2 complete a costed batch");
    const full = { ...draftInput, complete: true, materials: [{ inventoryItemId: peanuts, quantity: "5" }, { inventoryItemId: jars, quantity: "10" }, { inventoryItemId: labels, quantity: "10" }] };
    const c1 = await PR.saveBatch(M, full);
    ok(c1.batch.status === "completed" && c1.batch.id === d1.batch.id, "draft completed");
    ok((await stock(peanuts)) === 5 && (await stock(jars)) === 10 && (await stock(labels)) === 10, "materials deducted");
    ok((await stock(fin250)) === 10, "finished products added");
    ok(c1.batch.cost.status === "complete" && c1.batch.cost.materialCost === "620.00", "cost complete: 500 + 100 + 20 = 620.00");
    ok((await value(fin250)) === 620, "finished stock carries the cost of what was used");
    const mv = await movesFor(c1.batch.id);
    ok(mv.filter((m) => m.source_type === "production_consumption").length === 3 && mv.filter((m) => m.source_type === "production_output").length === 1, "every line has its own movement");
    ok(c1.batch.movements.length === 4, "details list the movements");
    ok(c1.batch.yield.inputKg === "5.000" && c1.batch.yield.actualKg === "2.500", "yield: input 5 kg, actual 2.5 kg");
    ok(c1.batch.audit.length >= 2, "audit history recorded");

    console.log("3 repeats");
    const after1 = await counts();
    const r = await PR.saveBatch(M, full);
    ok(r.replayed === true && (await counts()).m === after1.m, "repeat adds no movements");
    await rejects(() => PR.saveBatch(M, { ...full, materials: [{ inventoryItemId: peanuts, quantity: "1" }] }), /already completed/, "same id with other details is refused");

    console.log("4 insufficient stock and bad input write nothing");
    const b4 = await counts();
    await rejects(() => PR.saveBatch(M, base({ complete: true, materials: [{ inventoryItemId: peanuts, quantity: "100" }], outputs: [{ productId: p250.productId, containers: "1", totalWeightKg: "0.25" }] })), /not enough ITpeanuts/i, "not enough peanuts");
    await rejects(() => PR.saveBatch(M, base({ complete: true, materials: [{ inventoryItemId: peanuts, quantity: "4" }], losses: [{ lossType: "raw_material", inventoryItemId: peanuts, quantity: "2", reason: "burnt" }], outputs: [{ productId: p250.productId, containers: "1", totalWeightKg: "0.25" }] })), /not enough ITpeanuts/i, "used + lost cannot exceed stock");
    ok((await counts()).b === b4.b && (await counts()).m === b4.m, "rejected batches left no draft and no movements");
    for (const [bad, re, label] of [
      [{ materials: [{ inventoryItemId: peanuts, quantity: "0" }] }, /above zero/, "quantity 0"],
      [{ materials: [{ inventoryItemId: peanuts, quantity: "-1" }] }, /number/, "negative quantity"],
      [{ materials: [{ inventoryItemId: peanuts, quantity: "abc" }] }, /number/, "text quantity"],
      [{ materials: [{ inventoryItemId: peanuts, quantity: "1" }, { inventoryItemId: peanuts, quantity: "2" }] }, /only once/, "same material twice"],
      [{ outputs: [{ productId: p250.productId, containers: "2.5", totalWeightKg: "1" }] }, /whole number/, "part of a container"],
      [{ losses: [{ lossType: "melted", quantity: "1", reason: "x y z" }] }, /loss type/, "unknown loss type"],
      [{ losses: [{ lossType: "spillage", quantity: "1", reason: "" }] }, /reason/, "loss with no reason"],
      [{ losses: [{ lossType: "raw_material", quantity: "1", reason: "burnt" }] }, /item that was lost/, "stock loss without an item"],
      [{ productionDate: "2026-02-31" }, /real production date/, "impossible date"],
    ]) {
      await rejects(() => PR.saveBatch(M, base({ ...bad })), re, `rejects ${label}`);
    }
    await rejects(() => PR.saveBatch(M, base({ complete: true, materials: [{ inventoryItemId: fin250, quantity: "1" }], outputs: [{ productId: p250.productId, containers: "1", totalWeightKg: "0.25" }] })), /finished products cannot be used up/, "finished product cannot be a material");
    await rejects(() => PR.saveBatch(M, base({ complete: true, materials: [{ inventoryItemId: peanuts, quantity: "1" }] })), /finished products that were made/, "completion needs output");
    await rejects(() => PR.saveBatch(M, base({ complete: true, outputs: [{ productId: p250.productId, containers: "1", totalWeightKg: "0.25" }] })), /material/, "completion needs materials");

    console.log("5 losses are separate; costed material loss is expensed once");
    const lossInput = base({
      complete: true,
      materials: [{ inventoryItemId: peanuts, quantity: "2" }],
      outputs: [{ productId: p500.productId, containers: "3", totalWeightKg: "1.5" }],
      losses: [
        { lossType: "raw_material", inventoryItemId: peanuts, quantity: "1", reason: "burnt in roasting" },
        { lossType: "spillage", quantity: "0.2", unit: "kg", reason: "spilled on the floor" },
      ],
    });
    const j0 = (await counts()).j;
    const c5 = await PR.saveBatch(M, lossInput);
    const lossMoves = (await movesFor(c5.batch.id)).filter((m) => m.source_type === "production_loss");
    ok(lossMoves.length === 1 && lossMoves[0].q === -1, "one stock loss movement; spillage has no stock item");
    ok((await stock(peanuts)) === 5 - 2 - 1, "peanuts: 5 - 2 used - 1 lost");
    ok((await counts()).j === j0 + 1, "one expense entry for the costed loss");
    const [je] = await rows(T, sql`select a.account_code, l.debit_amount::text d, l.credit_amount::text c from journal_entries e join journal_entry_lines l on l.journal_entry_id=e.id join chart_of_accounts a on a.id=l.account_id where e.source_type='production_loss' and e.source_id=${c5.batch.id} order by l.line_number limit 1`);
    ok(je.account_code === "5100" && je.d === "100.00", "loss expensed Dr 5100 100.00 (1 kg at 100.00/kg)");
    ok(c5.batch.losses.length === 2 && c5.batch.yield.lossKg === "1.200", "both losses recorded with reasons; 1.2 kg lost");
    ok(c5.batch.yield.expectedKg === "0.800" && c5.batch.yield.differenceKg === "0.700", "difference from expected is shown, not turned into a loss");

    console.log("6 cost incomplete when a material has no recorded cost");
    const c6 = await PR.saveBatch(M, base({ complete: true, materials: [{ inventoryItemId: sugar, quantity: "1" }, { inventoryItemId: labels, quantity: "2" }], outputs: [{ productId: p250.productId, containers: "2", totalWeightKg: "0.5" }] }));
    ok(c6.batch.cost.status === "incomplete" && c6.batch.cost.materialCost === null, "cost marked incomplete, no invented amount");
    ok((await movesFor(c6.batch.id)).every((m) => m.c === null), "no movement carries a made-up cost");
    ok((await stock(sugar)) === 4, "stock still moves");

    console.log("7 permissions");
    await setRole("sales_operator");
    await rejects(() => PR.productionSummary(M, BIZ), /Forbidden/, "operator cannot see production");
    await rejects(() => PR.saveBatch(M, base()), /Forbidden/, "operator cannot save a batch");
    await setRole("staff");
    ok(Array.isArray((await PR.listBatches(M, { businessId: BIZ })).batches), "staff can view production (existing production.view permission)");
    await rejects(() => PR.saveBatch(M, base()), /Forbidden/, "staff cannot save a batch");
    await setRole("manager");
    await rejects(() => PR.reverseBatch(M, { businessId: BIZ, batchId: c1.batch.id, reason: "wrong count" }), /Forbidden/, "manager cannot reverse");
    ok((await PR.listProductionMaterials(M, BIZ)).items.some((i) => i.id === peanuts), "manager sees materials with stock");

    console.log("8 history, filters, dashboard");
    const all = await PR.listBatches(F, { businessId: BIZ });
    ok(all.batches.length >= 3, "history lists batches");
    ok((await PR.listBatches(F, { businessId: BIZ, status: "draft" })).batches.length === 0, "status filter");
    ok((await PR.listBatches(F, { businessId: BIZ, q: String(Number(c1.batch.batchNumber.slice(3))) })).batches.some((b) => b.id === c1.batch.id), "search by batch number");
    ok((await PR.listBatches(F, { businessId: BIZ, productId: p500.productId })).batches.every((b) => b.products.some((x) => x.includes("500g"))), "product filter");
    ok((await PR.listBatches(F, { businessId: BIZ, from: "2999-01-01" })).batches.length === 0, "date filter");
    const sum = await PR.productionSummary(F, BIZ);
    ok(sum.today.batches >= 3 && Number(sum.today.containers) >= 15, "dashboard counts today's batches and containers");
    ok(sum.stock.rawPeanuts.some((i) => i.name === "ITpeanuts" && Number(i.stock) >= 2) && sum.stock.finishedProducts.some((i) => Number(i.stock) >= 10), "dashboard stock comes from real movements, in each item's own unit");
    ok(sum.stock.packaging.some((i) => i.name === "ITjars") && sum.stock.ingredients.some((i) => i.name === "ITsugar"), "ingredients and packaging are grouped by category");
    const mats = await PR.listProductionMaterials(F, BIZ);
    ok(mats.items.find((i) => i.id === peanuts).unitCost === "100.00" && mats.items.find((i) => i.id === sugar).unitCost === null, "materials show a cost only when one is recorded");

    console.log("9 database protection");
    await rejects(() => T.transaction((t) => t.execute(sql`update production_batches set product_name='x' where id=${c1.batch.id}`)), /cannot be changed/, "completed batch cannot be edited");
    await rejects(() => T.transaction((t) => t.execute(sql`delete from production_batches where id=${c1.batch.id}`)), /cannot be deleted/, "batch cannot be deleted");
    await rejects(() => T.transaction((t) => t.execute(sql`update production_materials set quantity=1 where batch_id=${c1.batch.id}`)), /cannot be changed/, "completed lines cannot be edited");
    await rejects(() => T.transaction((t) => t.execute(sql`delete from production_outputs where batch_id=${c1.batch.id}`)), /cannot be changed/, "completed lines cannot be deleted");
    await rejects(() => T.transaction(() => stockIn(peanuts, -999, null, "production_consumption", "production_consumption")), /./, "stock can never go negative");

    console.log("10 correction by reversal");
    const finBefore = await stock(fin250);
    await rejects(() => PR.reverseBatch(F, { businessId: BIZ, batchId: c1.batch.id, reason: "x" }), /reason/, "reason is required");
    // pretend some of the finished jars were already sold
    await T.execute(sql`insert into inventory_stock_movements(business_id,inventory_item_id,source_type,source_id,movement_type,quantity_delta,unit,balance_after,idempotency_key,created_by_user_id) select ${BIZ},${fin250},'stock_adjustment',${randomUUID()},'adjustment_decrease',-9,base_unit,${finBefore - 9},${"it-" + randomUUID()},${F.userId} from inventory_items where id=${fin250}`);
    await rejects(() => PR.reverseBatch(F, { businessId: BIZ, batchId: c1.batch.id, reason: "wrong count" }), /already been sold/, "cannot take back products that are gone");
    await T.execute(sql`insert into inventory_stock_movements(business_id,inventory_item_id,source_type,source_id,movement_type,quantity_delta,unit,balance_after,idempotency_key,created_by_user_id) select ${BIZ},${fin250},'stock_adjustment',${randomUUID()},'adjustment_increase',9,base_unit,${finBefore},${"it-" + randomUUID()},${F.userId} from inventory_items where id=${fin250}`);
    const peaBefore = await stock(peanuts);
    const rev = await PR.reverseBatch(F, { businessId: BIZ, batchId: c1.batch.id, reason: "counted wrong" });
    ok(rev.batch.status === "reversed", "batch marked reversed");
    ok((await stock(peanuts)) === peaBefore + 5 && (await stock(jars)) === 10 + 10 && (await stock(fin250)) === finBefore - 10, "materials back, finished products removed");
    ok(rev.batch.movements.filter((m) => m.sourceType === "production_reversal").length === 4, "four reversal movements; originals kept");
    const rev2 = await PR.reverseBatch(F, { businessId: BIZ, batchId: c1.batch.id, reason: "again" });
    ok(rev2.replayed === true, "second reversal does nothing");
    const revLoss = await PR.reverseBatch(F, { businessId: BIZ, batchId: c5.batch.id, reason: "wrong batch" });
    ok(revLoss.batch.status === "reversed", "batch with a loss entry reverses (loss entry reversed too)");
    const tb = (await rows(T, sql`select coalesce(sum(debit_amount),0)::text d, coalesce(sum(credit_amount),0)::text c from journal_entry_lines where business_id=${BIZ}`))[0];
    ok(tb.d === tb.c, `ledger balanced (${tb.d})`);
    throw new Error("ROLLBACK_TEST");
  });
} catch (e) {
  if (e.message !== "ROLLBACK_TEST") { console.log("ERROR", e.stack || e.message); fail++; }
}
const [left] = await realTx(async (T) => Array.from(await T.execute(sql`select (select count(*) from production_batches)::int b,(select count(*) from inventory_items where name like 'IT%')::int i`)));
console.log("after rollback:", JSON.stringify(left));
console.log(`PASS ${pass} FAIL ${fail}`);
process.exit(fail ? 1 : 0);
