import { createHash } from "node:crypto";
import { and, asc, count, eq } from "drizzle-orm";
import { db } from "@/db";
import { expenseAttachments, expenses } from "@/db/schema";
import {
  requireActiveMember,
  writeAuditLog,
  type AuthenticatedContext,
} from "@/lib/auth/authorization";

export const EXPENSE_ATTACHMENT_MAX_BYTES = 1_310_720; // 1.25 MiB (base64 must fit the 2 MiB request limit)
export const EXPENSE_ATTACHMENT_MAX_PER_EXPENSE = 10;
export const EXPENSE_ATTACHMENT_CONTENT_TYPES = [
  "image/jpeg",
  "image/png",
  "image/webp",
] as const;
export type ExpenseAttachmentContentType =
  (typeof EXPENSE_ATTACHMENT_CONTENT_TYPES)[number];

/** Statuses in which receipts may still be removed (nothing approved yet). */
const REMOVABLE_STATUSES = new Set(["draft", "pending_approval", "rejected"]);
/** Statuses in which receipts may be added. */
const LOCKED_STATUSES = new Set(["posted", "voided"]);

const metadataColumns = {
  id: expenseAttachments.id,
  expenseId: expenseAttachments.expenseId,
  fileName: expenseAttachments.fileName,
  contentType: expenseAttachments.contentType,
  fileSizeBytes: expenseAttachments.fileSizeBytes,
  sha256: expenseAttachments.sha256,
  uploadedByUserId: expenseAttachments.uploadedByUserId,
  createdAt: expenseAttachments.createdAt,
};

type DbExecutor = Pick<typeof db, "select">;

/** Same visibility rule as getExpense: finance roles, or the creator. */
async function loadVisibleExpense(
  actor: AuthenticatedContext,
  businessId: string,
  expenseId: string,
  executor: DbExecutor = db,
  lock = false,
) {
  const membership = await requireActiveMember(actor, businessId);
  const query = executor
    .select({
      id: expenses.id,
      status: expenses.status,
      createdByUserId: expenses.createdByUserId,
      referenceNumber: expenses.referenceNumber,
    })
    .from(expenses)
    .where(and(eq(expenses.id, expenseId), eq(expenses.businessId, businessId)))
    .limit(1);
  const [expense] = lock ? await query.for("update") : await query;
  if (!expense) {
    throw new Error("Not found: expense not found");
  }
  const canViewAll =
    membership.role === "partner" ||
    membership.role === "manager" ||
    membership.role === "accountant";
  if (!canViewAll && expense.createdByUserId !== actor.userId) {
    throw new Error("Forbidden: insufficient permission to view this expense");
  }
  return { expense, membership };
}

export async function listExpenseAttachments(
  actor: AuthenticatedContext,
  businessId: string,
  expenseId: string,
) {
  await loadVisibleExpense(actor, businessId, expenseId);
  return db
    .select(metadataColumns)
    .from(expenseAttachments)
    .where(
      and(
        eq(expenseAttachments.businessId, businessId),
        eq(expenseAttachments.expenseId, expenseId),
      ),
    )
    .orderBy(asc(expenseAttachments.createdAt));
}

export async function getExpenseAttachment(
  actor: AuthenticatedContext,
  businessId: string,
  expenseId: string,
  attachmentId: string,
) {
  await loadVisibleExpense(actor, businessId, expenseId);
  const [row] = await db
    .select({ ...metadataColumns, data: expenseAttachments.data })
    .from(expenseAttachments)
    .where(
      and(
        eq(expenseAttachments.id, attachmentId),
        eq(expenseAttachments.businessId, businessId),
        eq(expenseAttachments.expenseId, expenseId),
      ),
    )
    .limit(1);
  if (!row) {
    throw new Error("Not found: receipt not found");
  }
  return row;
}

function sniffContentType(data: Buffer): ExpenseAttachmentContentType | null {
  if (data.length >= 3 && data[0] === 0xff && data[1] === 0xd8 && data[2] === 0xff) {
    return "image/jpeg";
  }
  if (
    data.length >= 8 &&
    data.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))
  ) {
    return "image/png";
  }
  if (
    data.length >= 12 &&
    data.subarray(0, 4).toString("ascii") === "RIFF" &&
    data.subarray(8, 12).toString("ascii") === "WEBP"
  ) {
    return "image/webp";
  }
  return null;
}

export async function addExpenseAttachment(
  actor: AuthenticatedContext,
  input: {
    businessId: string;
    expenseId: string;
    clientUploadId: string;
    fileName: string;
    contentType: ExpenseAttachmentContentType;
    data: Buffer;
  },
) {
  if (input.data.length === 0) {
    throw new Error("Conflict: the receipt photo is empty");
  }
  if (input.data.length > EXPENSE_ATTACHMENT_MAX_BYTES) {
    throw new Error("Conflict: the receipt photo is too large (max 1.25 MB)");
  }
  const actualType = sniffContentType(input.data);
  if (!actualType || actualType !== input.contentType) {
    throw new Error("Conflict: the file is not a JPEG, PNG or WebP photo");
  }
  const sha256 = createHash("sha256").update(input.data).digest("hex");

  return db.transaction(async (tx) => {
    const { expense } = await loadVisibleExpense(
      actor,
      input.businessId,
      input.expenseId,
      tx,
      true,
    );

    // A repeated upload (the phone never got the first reply) returns the
    // original instead of storing a duplicate.
    const [existing] = await tx
      .select(metadataColumns)
      .from(expenseAttachments)
      .where(
        and(
          eq(expenseAttachments.businessId, input.businessId),
          eq(expenseAttachments.clientUploadId, input.clientUploadId),
        ),
      )
      .limit(1);
    if (existing) {
      if (existing.expenseId !== input.expenseId || existing.sha256 !== sha256) {
        throw new Error("Conflict: this upload id was already used for a different receipt");
      }
      return { attachment: existing, idempotent: true };
    }

    if (LOCKED_STATUSES.has(expense.status)) {
      throw new Error("Conflict: receipts cannot be added to a posted or voided expense");
    }

    const [{ value: existingCount }] = await tx
      .select({ value: count() })
      .from(expenseAttachments)
      .where(
        and(
          eq(expenseAttachments.businessId, input.businessId),
          eq(expenseAttachments.expenseId, input.expenseId),
        ),
      );
    if (existingCount >= EXPENSE_ATTACHMENT_MAX_PER_EXPENSE) {
      throw new Error(
        `Conflict: an expense can have at most ${EXPENSE_ATTACHMENT_MAX_PER_EXPENSE} receipt photos`,
      );
    }

    const [created] = await tx
      .insert(expenseAttachments)
      .values({
        businessId: input.businessId,
        expenseId: input.expenseId,
        clientUploadId: input.clientUploadId,
        fileName: input.fileName,
        contentType: input.contentType,
        fileSizeBytes: input.data.length,
        sha256,
        data: input.data,
        uploadedByUserId: actor.userId,
      })
      .returning(metadataColumns);

    await writeAuditLog(
      actor,
      {
        businessId: input.businessId,
        action: "expense_attachment.added",
        entityType: "expense_attachment",
        entityId: created.id,
        newValues: {
          expenseId: input.expenseId,
          fileName: created.fileName,
          contentType: created.contentType,
          fileSizeBytes: created.fileSizeBytes,
          sha256,
        },
      },
      tx,
    );

    return { attachment: created, idempotent: false };
  });
}

export async function removeExpenseAttachment(
  actor: AuthenticatedContext,
  businessId: string,
  expenseId: string,
  attachmentId: string,
) {
  return db.transaction(async (tx) => {
    const { expense } = await loadVisibleExpense(actor, businessId, expenseId, tx, true);
    const [row] = await tx
      .select(metadataColumns)
      .from(expenseAttachments)
      .where(
        and(
          eq(expenseAttachments.id, attachmentId),
          eq(expenseAttachments.businessId, businessId),
          eq(expenseAttachments.expenseId, expenseId),
        ),
      )
      .limit(1);
    if (!row) {
      throw new Error("Not found: receipt not found");
    }
    if (row.uploadedByUserId !== actor.userId) {
      throw new Error("Forbidden: only the person who added this receipt can remove it");
    }
    if (!REMOVABLE_STATUSES.has(expense.status)) {
      throw new Error("Conflict: receipts cannot be removed after the expense is approved");
    }

    await tx
      .delete(expenseAttachments)
      .where(
        and(
          eq(expenseAttachments.id, attachmentId),
          eq(expenseAttachments.businessId, businessId),
        ),
      );

    await writeAuditLog(
      actor,
      {
        businessId,
        action: "expense_attachment.removed",
        entityType: "expense_attachment",
        entityId: row.id,
        oldValues: {
          expenseId,
          fileName: row.fileName,
          fileSizeBytes: row.fileSizeBytes,
          sha256: row.sha256,
        },
      },
      tx,
    );
    return { removed: true };
  });
}
