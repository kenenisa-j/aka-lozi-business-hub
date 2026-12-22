import type { AuthorizedRequest } from "@/features/expenses/expenses-api";

/**
 * Receipt photos for expenses.
 *
 * A photo is compressed on the phone, saved in the app's documents folder
 * (so it survives restarts and offline periods) and only then sent to
 * AKA LOZI. A receipt counts as attached only once the server has it.
 */

export type ReceiptContentType = "image/jpeg" | "image/png" | "image/webp";

/** A receipt stored on the server (metadata only). */
export interface ReceiptAttachment {
  id: string;
  expenseId: string;
  fileName: string;
  contentType: ReceiptContentType;
  fileSizeBytes: number;
  uploadedByUserId: string;
  createdAt: string;
}

/** A receipt photo saved on this phone, not necessarily sent yet. */
export interface LocalReceipt {
  /** Sent with the upload so a retry never stores the photo twice. */
  clientUploadId: string;
  localUri: string;
  fileName: string;
  contentType: ReceiptContentType;
  sizeBytes: number;
  /** True once AKA LOZI confirmed it has the photo. */
  uploaded: boolean;
}

export const MAX_RECEIPT_BYTES = 1_310_720; // must match the backend limit
export const MAX_RECEIPTS_PER_EXPENSE = 10;
const MAX_EDGE_PX = 1600;

const CONTENT_TYPES: readonly ReceiptContentType[] = ["image/jpeg", "image/png", "image/webp"];

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function parseAttachment(value: unknown): ReceiptAttachment {
  if (!isRecord(value)) throw invalid("receipt");
  const { id, expenseId, fileName, contentType, fileSizeBytes, uploadedByUserId, createdAt } =
    value;
  if (
    typeof id !== "string" ||
    typeof expenseId !== "string" ||
    typeof fileName !== "string" ||
    typeof contentType !== "string" ||
    !CONTENT_TYPES.includes(contentType as ReceiptContentType) ||
    typeof fileSizeBytes !== "number" ||
    typeof uploadedByUserId !== "string" ||
    typeof createdAt !== "string"
  ) {
    throw invalid("receipt");
  }
  return {
    id,
    expenseId,
    fileName,
    contentType: contentType as ReceiptContentType,
    fileSizeBytes,
    uploadedByUserId,
    createdAt,
  };
}

function invalid(what: string): Error {
  const error = new Error(`AKA LOZI sent an unexpected ${what} response.`);
  error.name = "InvalidPayloadError";
  return error;
}

export function parseReceiptList(payload: unknown): ReceiptAttachment[] {
  if (!isRecord(payload) || !Array.isArray(payload.attachments)) throw invalid("receipt list");
  return payload.attachments.map(parseAttachment);
}

export function parseReceiptPhoto(payload: unknown): ReceiptAttachment & { dataBase64: string } {
  if (!isRecord(payload) || !isRecord(payload.attachment)) throw invalid("receipt");
  const meta = parseAttachment(payload.attachment);
  const data = payload.attachment.dataBase64;
  if (typeof data !== "string" || data.length === 0) throw invalid("receipt");
  return { ...meta, dataBase64: data };
}

export function receiptsPath(businessId: string, expenseId: string, attachmentId?: string): string {
  // Built here (not via expenses-api) to avoid a circular import.
  const base = `/api/v1/businesses/${encodeURIComponent(businessId)}/expenses/${encodeURIComponent(expenseId)}/attachments`;
  return attachmentId ? `${base}/${encodeURIComponent(attachmentId)}` : base;
}

/** Sends one saved photo. Safe to repeat: the server de-duplicates by clientUploadId. */
export async function uploadReceipt(
  request: AuthorizedRequest,
  businessId: string,
  expenseId: string,
  receipt: LocalReceipt,
): Promise<ReceiptAttachment> {
  const dataBase64 = await readLocalReceipt(receipt.localUri);
  const payload = await request<unknown>(receiptsPath(businessId, expenseId), {
    method: "POST",
    body: {
      clientUploadId: receipt.clientUploadId,
      fileName: receipt.fileName,
      contentType: receipt.contentType,
      dataBase64,
    },
  });
  if (!isRecord(payload)) throw invalid("receipt");
  return parseAttachment(payload.attachment);
}

export async function removeReceipt(
  request: AuthorizedRequest,
  businessId: string,
  expenseId: string,
  attachmentId: string,
): Promise<void> {
  await request(receiptsPath(businessId, expenseId, attachmentId), { method: "DELETE" });
}

// ---------------------------------------------------------------------------
// On-phone photo handling (native modules are loaded lazily so unit tests and
// screens that never touch receipts don't need them).
// ---------------------------------------------------------------------------

export class ReceiptPhotoError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ReceiptPhotoError";
  }
}

function newUploadId(): string {
  // RFC 4122 v4 from Math.random: fine for a de-duplication id (not a secret).
  return "xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx".replace(/[xy]/g, (c) => {
    const r = (Math.random() * 16) | 0;
    return (c === "x" ? r : (r & 0x3) | 0x8).toString(16);
  });
}

/**
 * Opens the camera or the photo library. Resolves null when the user cancels.
 * Throws ReceiptPhotoError with a plain message when permission is refused.
 */
export async function pickReceiptPhoto(source: "camera" | "library"): Promise<string | null> {
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const ImagePicker = require("expo-image-picker") as typeof import("expo-image-picker");
  if (source === "camera") {
    const permission = await ImagePicker.requestCameraPermissionsAsync();
    if (!permission.granted) {
      throw new ReceiptPhotoError(
        "AKA LOZI needs permission to use the camera. Allow it in your phone settings, or choose a photo from the gallery.",
      );
    }
    const result = await ImagePicker.launchCameraAsync({ mediaTypes: ["images"], quality: 1 });
    return result.canceled ? null : (result.assets[0]?.uri ?? null);
  }
  const permission = await ImagePicker.requestMediaLibraryPermissionsAsync();
  if (!permission.granted) {
    throw new ReceiptPhotoError(
      "AKA LOZI needs permission to open your photos. Allow it in your phone settings.",
    );
  }
  const result = await ImagePicker.launchImageLibraryAsync({
    mediaTypes: ["images"],
    quality: 1,
  });
  return result.canceled ? null : (result.assets[0]?.uri ?? null);
}

/**
 * Shrinks the photo (long edge ≤ 1600 px, JPEG) and saves it in the app's
 * documents folder, where it stays until it has been sent.
 */
export async function saveReceiptPhoto(sourceUri: string): Promise<LocalReceipt> {
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const Manipulator = require("expo-image-manipulator") as typeof import("expo-image-manipulator");
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const FS = require("expo-file-system") as typeof import("expo-file-system");

  const probe = await Manipulator.ImageManipulator.manipulate(sourceUri).renderAsync();
  const resize =
    Math.max(probe.width, probe.height) > MAX_EDGE_PX
      ? probe.width >= probe.height
        ? { width: MAX_EDGE_PX }
        : { height: MAX_EDGE_PX }
      : null;
  const compress = async (quality: number) => {
    const context = Manipulator.ImageManipulator.manipulate(sourceUri);
    if (resize) context.resize(resize);
    const image = await context.renderAsync();
    return image.saveAsync({ compress: quality, format: Manipulator.SaveFormat.JPEG });
  };

  let saved = await compress(0.6);
  let temp = new FS.File(saved.uri);
  if ((temp.size ?? 0) > MAX_RECEIPT_BYTES) {
    saved = await compress(0.35);
    temp = new FS.File(saved.uri);
  }
  const size = temp.size ?? 0;
  if (size <= 0 || size > MAX_RECEIPT_BYTES) {
    throw new ReceiptPhotoError("This photo is too large to attach. Try taking it again closer up.");
  }

  const folder = new FS.Directory(FS.Paths.document, "receipts");
  if (!folder.exists) folder.create({ intermediates: true });
  const clientUploadId = newUploadId();
  const fileName = `receipt-${clientUploadId.slice(0, 8)}.jpg`;
  const destination = new FS.File(folder, fileName);
  temp.moveSync(destination);
  return {
    clientUploadId,
    localUri: destination.uri,
    fileName,
    contentType: "image/jpeg",
    sizeBytes: size,
    uploaded: false,
  };
}

export async function readLocalReceipt(localUri: string): Promise<string> {
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const FS = require("expo-file-system") as typeof import("expo-file-system");
  const file = new FS.File(localUri);
  if (!file.exists) {
    throw new ReceiptPhotoError(
      "The receipt photo is no longer on this phone. Remove it and add it again.",
    );
  }
  return file.base64();
}

/** Deletes the on-phone copy (after it was sent, or when the user removes it). */
export function deleteLocalReceipt(localUri: string): void {
  try {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const FS = require("expo-file-system") as typeof import("expo-file-system");
    const file = new FS.File(localUri);
    if (file.exists) file.delete();
  } catch {
    // Best effort: a leftover file is harmless.
  }
}
