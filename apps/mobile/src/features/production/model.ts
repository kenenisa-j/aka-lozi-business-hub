import type { OutboxEntry, OutboxStatus } from "@/offline/outbox";

/**
 * Pure production rules for the phone: the batch being prepared, what must be
 * true before it can be completed, the numbers shown before confirming, and how
 * batches waiting on this phone are told apart from batches AKA LOZI has completed.
 */

export const PRODUCTION_TAG = "production.batch";

export const LOSS_TYPES: ReadonlyArray<{ value: string; label: string; needsItem: boolean }> = [
  { value: "raw_material", label: "Raw material", needsItem: true },
  { value: "ingredient", label: "Ingredient", needsItem: true },
  { value: "processing", label: "Processing loss", needsItem: false },
  { value: "spillage", label: "Spillage", needsItem: false },
  { value: "damaged_container", label: "Damaged containers", needsItem: true },
  { value: "damaged_label", label: "Damaged labels", needsItem: true },
  { value: "finished_product", label: "Finished product", needsItem: true },
  { value: "other", label: "Other", needsItem: false },
];

export function lossLabel(value: string): string {
  return LOSS_TYPES.find((t) => t.value === value)?.label ?? "Other";
}

// ---------------------------------------------------------------- numbers

export function toMilli(value: string): bigint | null {
  const m = /^(\d{1,9})(?:\.(\d{1,3}))?$/.exec(value.trim());
  if (!m) return null;
  return BigInt(m[1] as string) * BigInt(1000) + BigInt((m[2] ?? "").padEnd(3, "0") || "0");
}

export function fmtMilli(milli: bigint): string {
  const neg = milli < BigInt(0);
  const abs = neg ? -milli : milli;
  const frac = (abs % BigInt(1000)).toString().padStart(3, "0").replace(/0+$/, "");
  return `${neg ? "-" : ""}${(abs / BigInt(1000)).toString()}${frac ? `.${frac}` : ""}`;
}

export function toCents(value: string): bigint | null {
  const m = /^(\d{1,12})(?:\.(\d{1,2}))?$/.exec(value.trim());
  if (!m) return null;
  return BigInt(m[1] as string) * BigInt(100) + BigInt((m[2] ?? "").padEnd(2, "0") || "0");
}

export function fmtCents(cents: bigint): string {
  return `${(cents / BigInt(100)).toString()}.${(cents % BigInt(100)).toString().padStart(2, "0")}`;
}

function kgOf(milli: bigint, unit: string): bigint {
  const u = unit.trim().toLowerCase();
  if (u === "kg" || u === "kgs") return milli;
  if (u === "g" || u === "gram" || u === "grams") return milli / BigInt(1000);
  return BigInt(0);
}

// ------------------------------------------------------------- materials list

export interface MaterialItem {
  id: string;
  itemCode: string;
  name: string;
  category: string;
  unit: string;
  stock: string;
  isFinishedProduct: boolean;
  unitCost: string | null;
}

type Rec = Record<string, unknown>;
const rec = (v: unknown): Rec | null => (typeof v === "object" && v !== null ? (v as Rec) : null);
const str = (v: unknown): string | null => (typeof v === "string" ? v : null);

function invalid(): Error {
  const error = new Error("AKA LOZI sent an unexpected production response.");
  error.name = "InvalidPayloadError";
  return error;
}

function arr(payload: unknown, key: string): Rec[] {
  const root = rec(payload);
  if (!root || !Array.isArray(root[key])) throw invalid();
  return (root[key] as unknown[]).flatMap((x) => (rec(x) ? [rec(x) as Rec] : []));
}

export function parseMaterials(payload: unknown): MaterialItem[] {
  return arr(payload, "items").flatMap((r) => {
    const id = str(r.id);
    const name = str(r.name);
    if (!id || !name) return [];
    return [
      {
        id,
        itemCode: str(r.itemCode) ?? "",
        name,
        category: str(r.category) ?? "other",
        unit: str(r.unit) ?? "",
        stock: str(r.stock) ?? "0",
        isFinishedProduct: r.isFinishedProduct === true,
        unitCost: str(r.unitCost),
      },
    ];
  });
}

export interface StockGroupItem {
  id: string;
  name: string;
  unit: string;
  stock: string;
}

export interface ProductionSummary {
  date: string;
  today: { batches: number; containers: string; weightKg: string };
  stock: { rawPeanuts: StockGroupItem[]; ingredients: StockGroupItem[]; packaging: StockGroupItem[]; finishedProducts: StockGroupItem[] };
  lowStock: Array<{ id: string; name: string; unit: string; isFinishedProduct: boolean }>;
  recent: BatchListItem[];
}

function group(v: unknown): StockGroupItem[] {
  return (Array.isArray(v) ? v : []).flatMap((x) => {
    const r = rec(x);
    const id = r ? str(r.id) : null;
    const name = r ? str(r.name) : null;
    return r && id && name ? [{ id, name, unit: str(r.unit) ?? "", stock: str(r.stock) ?? "0" }] : [];
  });
}

export function parseSummary(payload: unknown): ProductionSummary {
  const root = rec(payload);
  const today = root ? rec(root.today) : null;
  const stock = root ? rec(root.stock) : null;
  if (!root || !today || !stock) throw invalid();
  return {
    date: str(root.date) ?? "",
    today: {
      batches: typeof today.batches === "number" ? today.batches : 0,
      containers: str(today.containers) ?? "0",
      weightKg: str(today.weightKg) ?? "0",
    },
    stock: {
      rawPeanuts: group(stock.rawPeanuts),
      ingredients: group(stock.ingredients),
      packaging: group(stock.packaging),
      finishedProducts: group(stock.finishedProducts),
    },
    lowStock: (Array.isArray(root.lowStock) ? root.lowStock : []).flatMap((x) => {
      const r = rec(x);
      const id = r ? str(r.id) : null;
      const name = r ? str(r.name) : null;
      return r && id && name ? [{ id, name, unit: str(r.unit) ?? "", isFinishedProduct: r.isFinishedProduct === true }] : [];
    }),
    recent: parseBatchRows(root.recent),
  };
}

// --------------------------------------------------------------- batches

export type BatchStatus = "draft" | "completed" | "reversed";

export interface BatchListItem {
  id: string;
  batchNumber: string;
  clientBatchId: string;
  productName: string;
  productionDate: string;
  responsibleName: string;
  status: BatchStatus;
  totalContainers: string;
  totalOutputKg: string;
  products: string[];
  costStatus: string | null;
}

function status(v: unknown): BatchStatus {
  return v === "completed" || v === "reversed" ? v : "draft";
}

function parseBatchRows(v: unknown): BatchListItem[] {
  return (Array.isArray(v) ? v : []).flatMap((x) => {
    const r = rec(x);
    const id = r ? str(r.id) : null;
    if (!r || !id) return [];
    return [
      {
        id,
        batchNumber: str(r.batchNumber) ?? "Batch",
        clientBatchId: str(r.clientBatchId) ?? "",
        productName: str(r.productName) ?? "",
        productionDate: str(r.productionDate) ?? "",
        responsibleName: str(r.responsibleName) ?? "",
        status: status(r.status),
        totalContainers: str(r.totalContainers) ?? "0",
        totalOutputKg: str(r.totalOutputKg) ?? "0",
        products: (Array.isArray(r.products) ? r.products : []).filter((p): p is string => typeof p === "string"),
        costStatus: str(r.costStatus),
      },
    ];
  });
}

export function parseBatchList(payload: unknown): BatchListItem[] {
  const root = rec(payload);
  if (!root || !Array.isArray(root.batches)) throw invalid();
  return parseBatchRows(root.batches);
}

export interface BatchDetail {
  id: string;
  batchNumber: string;
  clientBatchId: string;
  productName: string;
  productionDate: string;
  notes: string | null;
  responsibleName: string;
  status: BatchStatus;
  createdAt: string;
  completedAt: string | null;
  reversedAt: string | null;
  reversalReason: string | null;
  createdByUserId: string;
  completedByUserId: string | null;
  totalContainers: string;
  totalOutputKg: string;
  yield: { inputKg: string; lossKg: string; expectedKg: string; actualKg: string; differenceKg: string };
  cost: { status: string | null; materialCost: string | null };
  materials: Array<{ id: string; inventoryItemId: string; itemName: string; quantity: string; unit: string; totalCost: string | null }>;
  outputs: Array<{ id: string; productId: string; productName: string; sizeLabel: string; containers: string; totalWeightKg: string; totalCost: string | null }>;
  losses: Array<{ id: string; lossType: string; inventoryItemId: string | null; label: string; quantity: string; unit: string; reason: string; notes: string | null; totalCost: string | null }>;
  movements: Array<{ id: string; itemName: string; sourceType: string; quantityDelta: string; unit: string; balanceBefore: string | null; balanceAfter: string | null; createdAt: string }>;
  audit: Array<{ action: string; actorUserId: string | null; createdAt: string }>;
}

const list = (v: unknown): Rec[] => (Array.isArray(v) ? v.flatMap((x) => (rec(x) ? [rec(x) as Rec] : [])) : []);

export function parseBatchDetail(payload: unknown): BatchDetail {
  const root = rec(payload);
  const b = root ? rec(root.batch) : null;
  const id = b ? str(b.id) : null;
  if (!b || !id) throw invalid();
  const y = rec(b.yield) ?? {};
  const c = rec(b.cost) ?? {};
  return {
    id,
    batchNumber: str(b.batchNumber) ?? "Batch",
    clientBatchId: str(b.clientBatchId) ?? "",
    productName: str(b.productName) ?? "",
    productionDate: str(b.productionDate) ?? "",
    notes: str(b.notes),
    responsibleName: str(b.responsibleName) ?? "",
    status: status(b.status),
    createdAt: str(b.createdAt) ?? "",
    completedAt: str(b.completedAt),
    reversedAt: str(b.reversedAt),
    reversalReason: str(b.reversalReason),
    createdByUserId: str(b.createdByUserId) ?? "",
    completedByUserId: str(b.completedByUserId),
    totalContainers: str(b.totalContainers) ?? "0",
    totalOutputKg: str(b.totalOutputKg) ?? "0",
    yield: {
      inputKg: str(y.inputKg) ?? "0",
      lossKg: str(y.lossKg) ?? "0",
      expectedKg: str(y.expectedKg) ?? "0",
      actualKg: str(y.actualKg) ?? "0",
      differenceKg: str(y.differenceKg) ?? "0",
    },
    cost: { status: str(c.status), materialCost: str(c.materialCost) },
    materials: list(b.materials).map((m) => ({
      id: str(m.id) ?? "", inventoryItemId: str(m.inventoryItemId) ?? "", itemName: str(m.itemName) ?? "",
      quantity: str(m.quantity) ?? "0", unit: str(m.unit) ?? "", totalCost: str(m.totalCost),
    })),
    outputs: list(b.outputs).map((o) => ({
      id: str(o.id) ?? "", productId: str(o.productId) ?? "", productName: str(o.productName) ?? "",
      sizeLabel: str(o.sizeLabel) ?? "", containers: str(o.containers) ?? "0", totalWeightKg: str(o.totalWeightKg) ?? "0", totalCost: str(o.totalCost),
    })),
    losses: list(b.losses).map((l) => ({
      id: str(l.id) ?? "", lossType: str(l.lossType) ?? "other", inventoryItemId: str(l.inventoryItemId), label: str(l.label) ?? "",
      quantity: str(l.quantity) ?? "0", unit: str(l.unit) ?? "", reason: str(l.reason) ?? "", notes: str(l.notes), totalCost: str(l.totalCost),
    })),
    movements: list(b.movements).map((m) => ({
      id: str(m.id) ?? "", itemName: str(m.itemName) ?? "", sourceType: str(m.sourceType) ?? "",
      quantityDelta: str(m.quantityDelta) ?? "0", unit: str(m.unit) ?? "", balanceBefore: str(m.balanceBefore),
      balanceAfter: str(m.balanceAfter), createdAt: str(m.createdAt) ?? "",
    })),
    audit: list(b.audit).map((a) => ({ action: str(a.action) ?? "", actorUserId: str(a.actorUserId), createdAt: str(a.createdAt) ?? "" })),
  };
}

// --------------------------------------------------------------- the draft

export interface DraftLoss {
  key: string;
  lossType: string;
  inventoryItemId: string | null;
  label: string;
  unit: string;
  quantity: string;
  reason: string;
  notes: string;
}

export interface BatchDraft {
  clientBatchId: string;
  /** Set when this draft was loaded from a draft saved on AKA LOZI. */
  batchNumber: string | null;
  productName: string;
  productionDate: string;
  responsibleName: string;
  notes: string;
  /** inventoryItemId -> quantity text */
  materials: Record<string, string>;
  /** productId -> containers / weight text */
  outputs: Record<string, { containers: string; weightKg: string }>;
  losses: DraftLoss[];
}

export function emptyDraft(clientBatchId: string, today: string, responsibleName: string): BatchDraft {
  return {
    clientBatchId,
    batchNumber: null,
    productName: "Peanut butter",
    productionDate: today,
    responsibleName,
    notes: "",
    materials: {},
    outputs: {},
    losses: [],
  };
}

/** Rebuilds an editable draft from a draft batch saved on AKA LOZI, keeping its stable id. */
export function draftFromDetail(b: BatchDetail): BatchDraft {
  return {
    clientBatchId: b.clientBatchId,
    batchNumber: b.batchNumber,
    productName: b.productName,
    productionDate: b.productionDate,
    responsibleName: b.responsibleName,
    notes: b.notes ?? "",
    materials: Object.fromEntries(b.materials.map((m) => [m.inventoryItemId, m.quantity])),
    outputs: Object.fromEntries(b.outputs.map((o) => [o.productId, { containers: o.containers, weightKg: o.totalWeightKg }])),
    losses: b.losses.map((l, i) => ({
      key: l.id || `loss-${i}`,
      lossType: l.lossType,
      inventoryItemId: l.inventoryItemId,
      label: l.label,
      unit: l.unit,
      quantity: l.quantity,
      reason: l.reason,
      notes: l.notes ?? "",
    })),
  };
}

export interface ProductRef {
  id: string;
  name: string;
  sizeLabel: string;
  inventoryItemId: string;
}

export function usedMaterials(draft: BatchDraft) {
  return Object.entries(draft.materials).flatMap(([itemId, q]) => {
    const milli = toMilli(q);
    return milli !== null && milli > BigInt(0) ? [{ itemId, milli }] : [];
  });
}

export function madeOutputs(draft: BatchDraft) {
  return Object.entries(draft.outputs).flatMap(([productId, o]) => {
    const containers = toMilli(o.containers);
    const weight = toMilli(o.weightKg || "0");
    return containers !== null && containers > BigInt(0) && containers % BigInt(1000) === BigInt(0) && weight !== null
      ? [{ productId, containers, weight }]
      : [];
  });
}

export interface DraftProblem {
  step: "details" | "materials" | "output" | "losses";
  message: string;
}

/** Everything that stops a batch from being completed. Stock is only checked when `online`. */
export function draftProblems(
  draft: BatchDraft,
  materials: readonly MaterialItem[],
  products: readonly ProductRef[],
  online: boolean,
): DraftProblem[] {
  const out: DraftProblem[] = [];
  if (!draft.productName.trim()) out.push({ step: "details", message: "Enter the product being made." });
  if (!/^\d{4}-\d{2}-\d{2}$/.test(draft.productionDate)) out.push({ step: "details", message: "Choose the production date." });
  if (!draft.responsibleName.trim()) out.push({ step: "details", message: "Enter who is responsible." });

  for (const [itemId, q] of Object.entries(draft.materials)) {
    if (!q.trim()) continue;
    const item = materials.find((m) => m.id === itemId);
    const milli = toMilli(q);
    if (milli === null || milli <= BigInt(0)) {
      out.push({ step: "materials", message: `${item?.name ?? "A material"}: enter a quantity above zero.` });
    }
  }
  if (usedMaterials(draft).length === 0) out.push({ step: "materials", message: "Record at least one material that was used." });

  for (const [productId, o] of Object.entries(draft.outputs)) {
    if (!o.containers.trim() && !o.weightKg.trim()) continue;
    const p = products.find((x) => x.id === productId);
    const c = toMilli(o.containers);
    if (c === null || c <= BigInt(0) || c % BigInt(1000) !== BigInt(0)) {
      out.push({ step: "output", message: `${p ? `${p.name} ${p.sizeLabel}` : "A product"}: enter a whole number of containers.` });
    }
    if (o.weightKg.trim() && toMilli(o.weightKg) === null) {
      out.push({ step: "output", message: `${p ? `${p.name} ${p.sizeLabel}` : "A product"}: enter the weight in kg.` });
    }
  }
  if (madeOutputs(draft).length === 0) out.push({ step: "output", message: "Record the finished products that were made." });

  for (const l of draft.losses) {
    const type = LOSS_TYPES.find((t) => t.value === l.lossType);
    const q = toMilli(l.quantity);
    if (q === null || q <= BigInt(0)) out.push({ step: "losses", message: `${lossLabel(l.lossType)}: enter a quantity above zero.` });
    if (l.reason.trim().length < 3) out.push({ step: "losses", message: `${lossLabel(l.lossType)}: explain why it was lost.` });
    if (type?.needsItem && !l.inventoryItemId) out.push({ step: "losses", message: `${lossLabel(l.lossType)}: choose what was lost.` });
  }

  if (online) {
    for (const [itemId, need] of requiredByItem(draft)) {
      const item = materials.find((m) => m.id === itemId);
      const made = madeFor(draft, products).get(itemId) ?? BigInt(0);
      const stock = item ? toMilli(item.stock.replace(/^-/, "0")) : null;
      if (item && stock !== null && need > stock + made) {
        out.push({
          step: "materials",
          message: `Not enough ${item.name}: ${fmtMilli(stock)} ${item.unit} in stock, ${fmtMilli(need)} needed.`,
        });
      }
    }
  }
  return out;
}

/** Quantity of each item that completing the batch would take out (used + lost). */
export function requiredByItem(draft: BatchDraft): Map<string, bigint> {
  const need = new Map<string, bigint>();
  for (const m of usedMaterials(draft)) need.set(m.itemId, (need.get(m.itemId) ?? BigInt(0)) + m.milli);
  for (const l of draft.losses) {
    const q = toMilli(l.quantity);
    if (l.inventoryItemId && q !== null && q > BigInt(0)) need.set(l.inventoryItemId, (need.get(l.inventoryItemId) ?? BigInt(0)) + q);
  }
  return need;
}

function madeFor(draft: BatchDraft, products: readonly ProductRef[]): Map<string, bigint> {
  const made = new Map<string, bigint>();
  for (const o of madeOutputs(draft)) {
    const p = products.find((x) => x.id === o.productId);
    if (p) made.set(p.inventoryItemId, (made.get(p.inventoryItemId) ?? BigInt(0)) + o.containers);
  }
  return made;
}

export interface StockChange {
  itemId: string;
  name: string;
  unit: string;
  before: string;
  change: string;
  after: string;
}

/** What will happen to stock, line by line, for the confirmation screen. */
export function stockChanges(
  draft: BatchDraft,
  materials: readonly MaterialItem[],
  products: readonly ProductRef[],
): StockChange[] {
  const delta = new Map<string, bigint>();
  for (const [id, n] of requiredByItem(draft)) delta.set(id, -n);
  for (const [id, n] of madeFor(draft, products)) delta.set(id, (delta.get(id) ?? BigInt(0)) + n);
  return [...delta.entries()].flatMap(([itemId, d]) => {
    const item = materials.find((m) => m.id === itemId);
    const before = item ? toMilli(item.stock.replace(/^-/, "0")) : null;
    if (!item || before === null) return [];
    return [{ itemId, name: item.name, unit: item.unit, before: fmtMilli(before), change: `${d > BigInt(0) ? "+" : ""}${fmtMilli(d)}`, after: fmtMilli(before + d) }];
  });
}

export interface ConfirmationNumbers {
  peanutsKg: string;
  otherIngredients: Array<{ name: string; quantity: string; unit: string }>;
  packaging: Array<{ name: string; quantity: string; unit: string }>;
  containers: string;
  outputKg: string;
  lossKg: string;
  expectedKg: string;
  differenceKg: string;
  /** Estimated cost in ETB, only when every material has a recorded cost. */
  estimatedCost: string | null;
}

const PACKAGING = ["packaging_materials", "jars_and_lids", "labels"];

export function confirmationNumbers(
  draft: BatchDraft,
  materials: readonly MaterialItem[],
): ConfirmationNumbers {
  let peanuts = BigInt(0);
  let input = BigInt(0);
  const others: ConfirmationNumbers["otherIngredients"] = [];
  const packaging: ConfirmationNumbers["packaging"] = [];
  let cost = BigInt(0);
  let costKnown = true;
  for (const m of usedMaterials(draft)) {
    const item = materials.find((x) => x.id === m.itemId);
    if (!item) continue;
    const line = { name: item.name, quantity: fmtMilli(m.milli), unit: item.unit };
    input += kgOf(m.milli, item.unit);
    if (item.category === "peanuts") peanuts += kgOf(m.milli, item.unit);
    else if (PACKAGING.includes(item.category)) packaging.push(line);
    else others.push(line);
    const unitCost = item.unitCost ? toCents(item.unitCost) : null;
    if (unitCost === null) costKnown = false;
    else cost += (unitCost * m.milli + BigInt(500)) / BigInt(1000);
  }
  let lossKg = BigInt(0);
  for (const l of draft.losses) {
    const q = toMilli(l.quantity);
    if (q !== null) lossKg += kgOf(q, l.inventoryItemId ? materials.find((x) => x.id === l.inventoryItemId)?.unit ?? "" : l.unit || "kg");
  }
  let containers = BigInt(0);
  let outputKg = BigInt(0);
  for (const o of madeOutputs(draft)) {
    containers += o.containers;
    outputKg += o.weight;
  }
  const expected = input > lossKg ? input - lossKg : BigInt(0);
  return {
    peanutsKg: fmtMilli(peanuts),
    otherIngredients: others,
    packaging,
    containers: fmtMilli(containers),
    outputKg: fmtMilli(outputKg),
    lossKg: fmtMilli(lossKg),
    expectedKg: fmtMilli(expected),
    differenceKg: fmtMilli(outputKg - expected),
    estimatedCost: costKnown && usedMaterials(draft).length > 0 ? fmtCents(cost) : null,
  };
}

// ------------------------------------------------------------ the request

export interface BatchBody extends Record<string, unknown> {
  clientBatchId: string;
  productName: string;
  productionDate: string;
  notes: string | null;
  responsibleName: string;
  complete: boolean;
  materials: Array<{ inventoryItemId: string; quantity: string }>;
  outputs: Array<{ productId: string; containers: string; totalWeightKg: string }>;
  losses: Array<{
    lossType: string;
    inventoryItemId: string | null;
    label: string | null;
    quantity: string;
    unit: string | null;
    reason: string;
    notes: string | null;
  }>;
}

export function buildBatchBody(draft: BatchDraft, complete: boolean): BatchBody {
  return {
    clientBatchId: draft.clientBatchId,
    productName: draft.productName.trim(),
    productionDate: draft.productionDate,
    notes: draft.notes.trim() || null,
    responsibleName: draft.responsibleName.trim(),
    complete,
    materials: usedMaterials(draft).map((m) => ({ inventoryItemId: m.itemId, quantity: fmtMilli(m.milli) })),
    outputs: madeOutputs(draft).map((o) => ({
      productId: o.productId,
      containers: fmtMilli(o.containers),
      totalWeightKg: fmtMilli(o.weight),
    })),
    losses: draft.losses.map((l) => ({
      lossType: l.lossType,
      inventoryItemId: l.inventoryItemId,
      label: l.inventoryItemId ? null : l.label.trim() || null,
      quantity: l.quantity.trim(),
      unit: l.inventoryItemId ? null : l.unit.trim() || "kg",
      reason: l.reason.trim(),
      notes: l.notes.trim() || null,
    })),
  };
}

export function buildBatchCall(businessId: string, body: BatchBody) {
  return {
    call: {
      businessId,
      method: "POST" as const,
      path: `/api/v1/businesses/${encodeURIComponent(businessId)}/production`,
      body,
      idempotencyKey: body.clientBatchId,
      tag: PRODUCTION_TAG,
      refId: body.clientBatchId,
    },
    display: {
      title: body.complete ? `Production: ${body.productName}` : `Draft production: ${body.productName}`,
      subtitle: `${body.outputs.length} ${body.outputs.length === 1 ? "product" : "products"} · ${body.productionDate}`,
    },
  };
}

// ------------------------------------------------ batches waiting on the phone

export type SyncState = "waiting" | "needs_attention" | "not_sent";

export const SYNC_LABELS: Record<SyncState | "completed" | "draft" | "reversed", string> = {
  waiting: "Waiting to sync",
  needs_attention: "Needs attention",
  not_sent: "Not sent",
  completed: "Completed",
  draft: "Draft",
  reversed: "Corrected",
};

export function syncStateOf(status: OutboxStatus): SyncState {
  return status === "conflict" ? "needs_attention" : status === "failed" ? "not_sent" : "waiting";
}

export interface QueuedBatch {
  entryId: string;
  clientBatchId: string;
  body: BatchBody;
  status: OutboxStatus;
  message: string | null;
}

export function queuedBatch(entry: OutboxEntry): QueuedBatch | null {
  const op = entry.operation;
  if (op.kind !== "api.call" || op.tag !== PRODUCTION_TAG) return null;
  const body = op.body as Partial<BatchBody>;
  if (typeof body.clientBatchId !== "string" || !Array.isArray(body.materials)) return null;
  return { entryId: entry.id, clientBatchId: body.clientBatchId, body: body as BatchBody, status: entry.status, message: entry.message };
}

export function findQueuedBatch(entries: readonly OutboxEntry[], clientBatchId: string): QueuedBatch | null {
  for (const e of entries) {
    const q = queuedBatch(e);
    if (q && q.clientBatchId === clientBatchId) return q;
  }
  return null;
}

export type HistoryItem =
  | { kind: "server"; key: string; date: string; batch: BatchListItem }
  | { kind: "queued"; key: string; date: string; queued: QueuedBatch };

/**
 * Batches from AKA LOZI plus those still on this phone. A queued batch whose id
 * is already on the server list (just accepted, or saved as a draft there) is
 * not shown twice unless it is still waiting to be completed.
 */
export function buildHistory(server: readonly BatchListItem[], entries: readonly OutboxEntry[]): HistoryItem[] {
  const serverIds = new Map(server.map((b) => [b.clientBatchId, b]));
  const items: HistoryItem[] = server.map((b) => ({ kind: "server", key: b.id, date: b.productionDate, batch: b }));
  for (const entry of entries) {
    const q = queuedBatch(entry);
    if (!q) continue;
    const onServer = serverIds.get(q.clientBatchId);
    if (onServer && (onServer.status !== "draft" || !q.body.complete)) continue;
    if (onServer) {
      const at = items.findIndex((i) => i.kind === "server" && i.batch.clientBatchId === q.clientBatchId);
      if (at >= 0) items.splice(at, 1);
    }
    items.push({ kind: "queued", key: `local-${q.clientBatchId}`, date: q.body.productionDate, queued: q });
  }
  return items.sort((a, b) => (a.date < b.date ? 1 : a.date > b.date ? -1 : 0));
}

export function matchesFilters(
  item: HistoryItem,
  f: { q: string; status: "all" | BatchStatus | "waiting"; from: string; to: string },
): boolean {
  const date = item.date;
  if (f.from && date < f.from) return false;
  if (f.to && date > f.to) return false;
  const status: string = item.kind === "server" ? item.batch.status : "waiting";
  if (f.status !== "all" && f.status !== status) return false;
  const q = f.q.trim().toLowerCase();
  if (!q) return true;
  const hay =
    item.kind === "server"
      ? [item.batch.batchNumber, item.batch.productName, item.batch.responsibleName, ...item.batch.products]
      : [item.queued.body.productName, item.queued.body.responsibleName];
  return hay.some((h) => h.toLowerCase().includes(q));
}
