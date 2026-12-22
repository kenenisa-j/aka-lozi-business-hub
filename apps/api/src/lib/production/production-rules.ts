import { createHash } from "node:crypto";

/** Pure production rules: no database, no framework. */

export const LOSS_TYPES = [
  "raw_material",
  "ingredient",
  "processing",
  "spillage",
  "damaged_container",
  "damaged_label",
  "finished_product",
  "other",
] as const;
export type LossType = (typeof LOSS_TYPES)[number];

/** Loss kinds that reduce a stock item. The rest (processing, spillage) only explain a difference. */
export const STOCK_LOSS_TYPES: readonly LossType[] = [
  "raw_material",
  "ingredient",
  "damaged_container",
  "damaged_label",
  "finished_product",
];

export const MAX_LINES = 40;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export function parseMilli(value: string, what: string, allowZero = false): bigint {
  const text = String(value).trim();
  if (!/^\d{1,9}(?:\.\d{1,3})?$/.test(text)) {
    throw new Error(`Conflict: ${what} must be a number with at most three decimals`);
  }
  const [whole, fraction = ""] = text.split(".");
  const milli = BigInt(whole as string) * 1000n + BigInt(fraction.padEnd(3, "0"));
  if (milli < 0n || (!allowZero && milli === 0n)) throw new Error(`Conflict: ${what} must be above zero`);
  if (milli > 100_000_000_000n) throw new Error(`Conflict: ${what} is too large`);
  return milli;
}

export function formatMilli(milli: bigint): string {
  const abs = milli < 0n ? -milli : milli;
  return `${milli < 0n ? "-" : ""}${abs / 1000n}.${(abs % 1000n).toString().padStart(3, "0")}`;
}

export function formatMinor(minor: bigint): string {
  const abs = minor < 0n ? -minor : minor;
  return `${minor < 0n ? "-" : ""}${abs / 100n}.${(abs % 100n).toString().padStart(2, "0")}`;
}

export interface BatchInput {
  clientBatchId: string;
  productName: string;
  productionDate: string;
  notes?: string | null;
  responsibleName: string;
  materials: Array<{ inventoryItemId: string; quantity: string }>;
  outputs: Array<{ productId: string; containers: string; totalWeightKg: string }>;
  losses: Array<{
    lossType: string;
    inventoryItemId?: string | null;
    label?: string | null;
    quantity: string;
    unit?: string | null;
    reason: string;
    notes?: string | null;
  }>;
  complete: boolean;
}

function text(value: string | null | undefined, what: string, min: number, max: number): string {
  const cleaned = String(value ?? "").trim().replace(/\s+/g, " ");
  if (cleaned.length < min || cleaned.length > max) {
    throw new Error(`Conflict: ${what} must be ${min === 0 ? "at most" : `${min} to`} ${max} characters`);
  }
  return cleaned;
}

export function isRealDate(value: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const d = new Date(`${value}T00:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === value;
}

/** Validates the shape of a batch and returns canonical lines. Throws "Conflict:" errors. */
export function normalizeBatch(input: BatchInput) {
  if (!UUID.test(input.clientBatchId)) throw new Error("Conflict: the batch id is not valid");
  if (!isRealDate(input.productionDate)) throw new Error("Conflict: choose a real production date");
  const productName = text(input.productName, "the product name", 1, 120);
  const responsibleName = text(input.responsibleName, "the responsible person", 1, 120);
  const notes = text(input.notes, "the notes", 0, 1000) || null;
  if (
    input.materials.length > MAX_LINES ||
    input.outputs.length > MAX_LINES ||
    input.losses.length > MAX_LINES
  ) {
    throw new Error("Conflict: too many lines in one batch");
  }

  const seenMaterial = new Set<string>();
  const materials = input.materials.map((m) => {
    if (!UUID.test(m.inventoryItemId)) throw new Error("Conflict: a material is not valid");
    if (seenMaterial.has(m.inventoryItemId)) throw new Error("Conflict: each material can be listed only once");
    seenMaterial.add(m.inventoryItemId);
    return { inventoryItemId: m.inventoryItemId, quantityMilli: parseMilli(m.quantity, "the material quantity") };
  });

  const seenProduct = new Set<string>();
  const outputs = input.outputs.map((o) => {
    if (!UUID.test(o.productId)) throw new Error("Conflict: a finished product is not valid");
    if (seenProduct.has(o.productId)) throw new Error("Conflict: each product and size can be listed only once");
    seenProduct.add(o.productId);
    const containersMilli = parseMilli(o.containers, "the number of containers");
    if (containersMilli % 1000n !== 0n) throw new Error("Conflict: containers must be a whole number");
    return {
      productId: o.productId,
      containersMilli,
      weightMilli: parseMilli(o.totalWeightKg || "0", "the total weight", true),
    };
  });

  const losses = input.losses.map((l) => {
    if (!(LOSS_TYPES as readonly string[]).includes(l.lossType)) throw new Error("Conflict: choose a loss type");
    const lossType = l.lossType as LossType;
    const itemId = l.inventoryItemId ?? null;
    if (itemId !== null && !UUID.test(itemId)) throw new Error("Conflict: a loss item is not valid");
    if (STOCK_LOSS_TYPES.includes(lossType) && itemId === null) {
      throw new Error("Conflict: choose the item that was lost");
    }
    const reason = text(l.reason, "the reason for a loss", 3, 500);
    return {
      lossType,
      inventoryItemId: itemId,
      label: itemId ? null : text(l.label || "Bulk peanut butter", "the loss label", 1, 120),
      quantityMilli: parseMilli(l.quantity, "the loss quantity"),
      unit: itemId ? null : text(l.unit || "kg", "the loss unit", 1, 20),
      reason,
      notes: text(l.notes, "the loss notes", 0, 500) || null,
    };
  });

  return { productName, responsibleName, notes, materials, outputs, losses };
}

export function assertCanComplete(n: ReturnType<typeof normalizeBatch>) {
  if (n.materials.length === 0) throw new Error("Conflict: record at least one material that was used");
  if (n.outputs.length === 0) throw new Error("Conflict: record the finished products that were made");
}

export function batchHash(clientBatchId: string, n: ReturnType<typeof normalizeBatch>, productionDate: string): string {
  const canonical = JSON.stringify({
    id: clientBatchId,
    date: productionDate,
    product: n.productName,
    who: n.responsibleName,
    notes: n.notes,
    m: [...n.materials].sort((a, b) => a.inventoryItemId.localeCompare(b.inventoryItemId)).map((m) => [m.inventoryItemId, m.quantityMilli.toString()]),
    o: [...n.outputs].sort((a, b) => a.productId.localeCompare(b.productId)).map((o) => [o.productId, o.containersMilli.toString(), o.weightMilli.toString()]),
    l: n.losses.map((l) => [l.lossType, l.inventoryItemId, l.label, l.quantityMilli.toString(), l.unit, l.reason, l.notes]),
  });
  return createHash("sha256").update(canonical).digest("hex");
}

/** Weight in kg-milli for a quantity in a weight unit, or null for other units (jars, pieces). */
export function kgMilli(quantityMilli: bigint, unit: string): bigint | null {
  const u = unit.trim().toLowerCase();
  if (u === "kg" || u === "kgs" || u === "kilogram" || u === "kilograms") return quantityMilli;
  if (u === "g" || u === "gram" || u === "grams") return quantityMilli / 1000n;
  return null;
}

export interface YieldSummary {
  inputKg: string;
  lossKg: string;
  expectedKg: string;
  actualKg: string;
  differenceKg: string;
}

/**
 * Expected output = weight of the materials used minus losses recorded in kg.
 * The difference is shown as it is. It is never turned into a loss on its own.
 */
export function yieldSummary(
  materials: ReadonlyArray<{ quantityMilli: bigint; unit: string }>,
  losses: ReadonlyArray<{ quantityMilli: bigint; unit: string }>,
  actualMilli: bigint,
): YieldSummary {
  let input = 0n;
  for (const m of materials) input += kgMilli(m.quantityMilli, m.unit) ?? 0n;
  let loss = 0n;
  for (const l of losses) loss += kgMilli(l.quantityMilli, l.unit) ?? 0n;
  const expected = input > loss ? input - loss : 0n;
  return {
    inputKg: formatMilli(input),
    lossKg: formatMilli(loss),
    expectedKg: formatMilli(expected),
    actualKg: formatMilli(actualMilli),
    differenceKg: formatMilli(actualMilli - expected),
  };
}

/** Splits a cost across outputs by weight (or by containers when no weights were given); remainder to the last. */
export function allocateCost(
  totalMinor: bigint,
  basis: ReadonlyArray<{ weightMilli: bigint; containersMilli: bigint }>,
): bigint[] {
  if (basis.length === 0) return [];
  const byWeight = basis.reduce((s, b) => s + b.weightMilli, 0n);
  const weights = basis.map((b) => (byWeight > 0n ? b.weightMilli : b.containersMilli));
  const sum = weights.reduce((s, w) => s + w, 0n);
  const result: bigint[] = [];
  let given = 0n;
  basis.forEach((_, i) => {
    if (i === basis.length - 1) {
      result.push(totalMinor - given);
    } else {
      const part = sum > 0n ? (totalMinor * (weights[i] as bigint)) / sum : 0n;
      result.push(part);
      given += part;
    }
  });
  return result;
}
