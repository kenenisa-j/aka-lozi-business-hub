import { and, asc, desc, eq, gt, inArray, isNull, ne, sql } from "drizzle-orm";
import { db } from "@/db";
import {
  announcementReads,
  announcements,
  businessMembers,
  conversationParticipants,
  conversations,
  messages,
  notifications,
} from "@/db/schema";
import {
  requireActiveMember,
  requireBusinessRole,
  writeAuditLog,
  type AuthenticatedContext,
} from "@/lib/auth/authorization";

export const MESSAGE_PAGE_SIZE = 100;
export const ANNOUNCEMENT_PRIORITIES = ["normal", "important", "urgent"] as const;
export type AnnouncementPriority = (typeof ANNOUNCEMENT_PRIORITIES)[number];
/** Roles allowed to publish and edit announcements. */
export const ANNOUNCEMENT_PUBLISHER_ROLES = ["partner", "manager"] as const;

// ---------------------------------------------------------------------------
// Conversations
// ---------------------------------------------------------------------------

async function requireParticipant(
  actor: AuthenticatedContext,
  businessId: string,
  conversationId: string,
) {
  await requireActiveMember(actor, businessId, undefined, { allowSalesOperator: true });
  const [row] = await db
    .select({ userId: conversationParticipants.userId })
    .from(conversationParticipants)
    .where(
      and(
        eq(conversationParticipants.conversationId, conversationId),
        eq(conversationParticipants.businessId, businessId),
        eq(conversationParticipants.userId, actor.userId),
      ),
    )
    .limit(1);
  if (!row) {
    throw new Error("Not found: conversation not found");
  }
}

export async function listConversations(actor: AuthenticatedContext, businessId: string) {
  await requireActiveMember(actor, businessId, undefined, { allowSalesOperator: true });

  const mine = await db
    .select({
      id: conversations.id,
      kind: conversations.kind,
      title: conversations.title,
      createdAt: conversations.createdAt,
      lastMessageAt: conversations.lastMessageAt,
      lastReadAt: conversationParticipants.lastReadAt,
    })
    .from(conversationParticipants)
    .innerJoin(
      conversations,
      and(
        eq(conversations.id, conversationParticipants.conversationId),
        eq(conversations.businessId, conversationParticipants.businessId),
      ),
    )
    .where(
      and(
        eq(conversationParticipants.businessId, businessId),
        eq(conversationParticipants.userId, actor.userId),
      ),
    )
    .orderBy(desc(sql`coalesce(${conversations.lastMessageAt}, ${conversations.createdAt})`));

  if (mine.length === 0) return { conversations: [] };
  const ids = mine.map((c) => c.id);

  const people = await db
    .select({
      conversationId: conversationParticipants.conversationId,
      userId: conversationParticipants.userId,
    })
    .from(conversationParticipants)
    .where(inArray(conversationParticipants.conversationId, ids));

  const lastMessages = await db.execute<{
    conversation_id: string;
    id: string;
    sender_user_id: string;
    body: string;
    created_at: Date | string;
  }>(sql`
    SELECT DISTINCT ON (conversation_id) conversation_id, id, sender_user_id, body, created_at
    FROM messages
    WHERE business_id = ${businessId}
      AND conversation_id IN (${sql.join(ids.map((id) => sql`${id}::uuid`), sql`, `)})
    ORDER BY conversation_id, created_at DESC
  `);

  const unread = await db.execute<{ conversation_id: string; unread: number }>(sql`
    SELECT m.conversation_id, count(*)::int AS unread
    FROM messages m
    JOIN conversation_participants p
      ON p.conversation_id = m.conversation_id AND p.user_id = ${actor.userId}::uuid
    WHERE m.business_id = ${businessId}
      AND m.sender_user_id <> ${actor.userId}::uuid
      AND (p.last_read_at IS NULL OR m.created_at > p.last_read_at)
      AND m.conversation_id IN (${sql.join(ids.map((id) => sql`${id}::uuid`), sql`, `)})
    GROUP BY m.conversation_id
  `);

  const lastById = new Map(lastMessages.map((r) => [r.conversation_id, r]));
  const unreadById = new Map(unread.map((r) => [r.conversation_id, Number(r.unread)]));

  return {
    conversations: mine.map((c) => {
      const last = lastById.get(c.id);
      return {
        id: c.id,
        kind: c.kind,
        title: c.title,
        createdAt: c.createdAt,
        lastMessageAt: c.lastMessageAt,
        participantUserIds: people.filter((p) => p.conversationId === c.id).map((p) => p.userId),
        unreadCount: unreadById.get(c.id) ?? 0,
        lastMessage: last
          ? {
              id: last.id,
              senderUserId: last.sender_user_id,
              body: last.body,
              createdAt: new Date(last.created_at),
            }
          : null,
      };
    }),
  };
}

export async function getConversation(
  actor: AuthenticatedContext,
  businessId: string,
  conversationId: string,
) {
  await requireParticipant(actor, businessId, conversationId);
  const [conversation] = await db
    .select()
    .from(conversations)
    .where(and(eq(conversations.id, conversationId), eq(conversations.businessId, businessId)))
    .limit(1);
  const people = await db
    .select({
      userId: conversationParticipants.userId,
      joinedAt: conversationParticipants.joinedAt,
      lastReadAt: conversationParticipants.lastReadAt,
    })
    .from(conversationParticipants)
    .where(eq(conversationParticipants.conversationId, conversationId));
  return {
    conversation: {
      id: conversation.id,
      kind: conversation.kind,
      title: conversation.title,
      createdByUserId: conversation.createdByUserId,
      createdAt: conversation.createdAt,
      lastMessageAt: conversation.lastMessageAt,
    },
    participants: people,
  };
}

export interface CreateConversationInput {
  businessId: string;
  participantUserIds: string[];
  title?: string | null;
}

export async function createConversation(actor: AuthenticatedContext, input: CreateConversationInput) {
  await requireActiveMember(actor, input.businessId, undefined, { allowSalesOperator: true });
  const others = [...new Set(input.participantUserIds)].filter((id) => id !== actor.userId);
  if (others.length === 0) {
    throw new Error("Conflict: choose at least one other person");
  }
  const kind = others.length === 1 ? "direct" : "group";
  const title = input.title?.trim() ? input.title.trim() : null;

  return db.transaction(async (tx) => {
    const members = await tx
      .select({ userId: businessMembers.userId })
      .from(businessMembers)
      .where(
        and(
          eq(businessMembers.businessId, input.businessId),
          eq(businessMembers.status, "active"),
          inArray(businessMembers.userId, others),
        ),
      );
    if (members.length !== others.length) {
      throw new Error("Conflict: everyone in a conversation must be an active member of the business");
    }

    const everyone = [actor.userId, ...others].sort();

    if (kind === "direct" || !title) {
      // One chat per set of people (an unnamed group counts too); serialise concurrent creations.
      await tx.execute(
        sql`SELECT pg_advisory_xact_lock(hashtext(${input.businessId + ":" + everyone.join(":")}))`,
      );
      const existing = await tx.execute<{ id: string }>(sql`
        SELECT c.id
        FROM conversations c
        WHERE c.business_id = ${input.businessId} AND c.kind = ${kind}
          AND (${kind} = 'direct' OR c.title IS NULL)
          AND (SELECT count(*) FROM conversation_participants p WHERE p.conversation_id = c.id) = ${everyone.length}
          AND (SELECT count(*) FROM conversation_participants p
               WHERE p.conversation_id = c.id AND p.user_id IN (${sql.join(everyone.map((id) => sql`${id}::uuid`), sql`, `)})) = ${everyone.length}
        ORDER BY c.created_at ASC
        LIMIT 1
      `);
      if (existing[0]) {
        return { conversationId: existing[0].id, created: false };
      }
    }

    const [conversation] = await tx
      .insert(conversations)
      .values({
        businessId: input.businessId,
        kind,
        title: kind === "group" ? title : null,
        createdByUserId: actor.userId,
      })
      .returning({ id: conversations.id });

    await tx.insert(conversationParticipants).values(
      everyone.map((userId) => ({
        conversationId: conversation.id,
        businessId: input.businessId,
        userId,
      })),
    );

    await writeAuditLog(
      actor,
      {
        businessId: input.businessId,
        action: "conversation.created",
        entityType: "conversation",
        entityId: conversation.id,
        newValues: { kind, participantCount: everyone.length },
      },
      tx,
    );

    return { conversationId: conversation.id, created: true };
  });
}

// ---------------------------------------------------------------------------
// Messages
// ---------------------------------------------------------------------------

export async function listMessages(
  actor: AuthenticatedContext,
  businessId: string,
  conversationId: string,
  options: { after?: Date } = {},
) {
  await requireParticipant(actor, businessId, conversationId);
  const where = and(
    eq(messages.businessId, businessId),
    eq(messages.conversationId, conversationId),
    options.after ? gt(messages.createdAt, options.after) : undefined,
  );

  const rows = options.after
    ? await db
        .select()
        .from(messages)
        .where(where)
        .orderBy(asc(messages.createdAt))
        .limit(MESSAGE_PAGE_SIZE)
    : (
        await db
          .select()
          .from(messages)
          .where(where)
          .orderBy(desc(messages.createdAt))
          .limit(MESSAGE_PAGE_SIZE)
      ).reverse();

  const people = await db
    .select({ userId: conversationParticipants.userId, lastReadAt: conversationParticipants.lastReadAt })
    .from(conversationParticipants)
    .where(eq(conversationParticipants.conversationId, conversationId));

  return {
    messages: rows.map((m) => ({
      id: m.id,
      clientMessageId: m.clientMessageId,
      senderUserId: m.senderUserId,
      body: m.body,
      createdAt: m.createdAt,
    })),
    // When each other person last opened the chat; the app turns this into "Seen".
    readReceipts: people
      .filter((p) => p.userId !== actor.userId)
      .map((p) => ({ userId: p.userId, lastReadAt: p.lastReadAt })),
  };
}

export async function sendMessage(
  actor: AuthenticatedContext,
  input: { businessId: string; conversationId: string; body: string; clientMessageId: string },
) {
  await requireParticipant(actor, input.businessId, input.conversationId);
  const body = input.body.trim();
  if (!body) {
    throw new Error("Conflict: a message cannot be empty");
  }

  return db.transaction(async (tx) => {
    const [existing] = await tx
      .select()
      .from(messages)
      .where(
        and(
          eq(messages.businessId, input.businessId),
          eq(messages.clientMessageId, input.clientMessageId),
        ),
      )
      .limit(1);
    if (existing) {
      if (existing.senderUserId !== actor.userId || existing.conversationId !== input.conversationId) {
        throw new Error("Conflict: this message id was already used");
      }
      return { idempotent: true, message: toMessage(existing) };
    }

    const [created] = await tx
      .insert(messages)
      .values({
        businessId: input.businessId,
        conversationId: input.conversationId,
        senderUserId: actor.userId,
        body,
        clientMessageId: input.clientMessageId,
      })
      .returning();

    await tx
      .update(conversations)
      .set({ lastMessageAt: created.createdAt })
      .where(eq(conversations.id, input.conversationId));
    await tx
      .update(conversationParticipants)
      .set({ lastReadAt: created.createdAt })
      .where(
        and(
          eq(conversationParticipants.conversationId, input.conversationId),
          eq(conversationParticipants.userId, actor.userId),
        ),
      );

    return { idempotent: false, message: toMessage(created) };
  });
}

function toMessage(m: typeof messages.$inferSelect) {
  return {
    id: m.id,
    clientMessageId: m.clientMessageId,
    senderUserId: m.senderUserId,
    body: m.body,
    createdAt: m.createdAt,
  };
}

export async function markConversationRead(
  actor: AuthenticatedContext,
  businessId: string,
  conversationId: string,
) {
  await requireParticipant(actor, businessId, conversationId);
  const now = new Date();
  await db
    .update(conversationParticipants)
    .set({ lastReadAt: now })
    .where(
      and(
        eq(conversationParticipants.conversationId, conversationId),
        eq(conversationParticipants.userId, actor.userId),
      ),
    );
  return { lastReadAt: now };
}

// ---------------------------------------------------------------------------
// Announcements
// ---------------------------------------------------------------------------

const announcementColumns = {
  id: announcements.id,
  title: announcements.title,
  body: announcements.body,
  priority: announcements.priority,
  authorUserId: announcements.authorUserId,
  createdAt: announcements.createdAt,
  updatedAt: announcements.updatedAt,
  archivedAt: announcements.archivedAt,
};

export async function listAnnouncements(actor: AuthenticatedContext, businessId: string) {
  await requireActiveMember(actor, businessId, undefined, { allowSalesOperator: true });
  const rows = await db
    .select({
      ...announcementColumns,
      readAt: announcementReads.readAt,
    })
    .from(announcements)
    .leftJoin(
      announcementReads,
      and(
        eq(announcementReads.announcementId, announcements.id),
        eq(announcementReads.userId, actor.userId),
      ),
    )
    .where(and(eq(announcements.businessId, businessId), isNull(announcements.archivedAt)))
    .orderBy(desc(announcements.createdAt))
    .limit(200);
  return {
    announcements: rows.map(({ readAt, ...a }) => ({ ...a, readByMe: readAt !== null })),
  };
}

export async function getAnnouncement(
  actor: AuthenticatedContext,
  businessId: string,
  announcementId: string,
) {
  const membership = await requireActiveMember(actor, businessId, undefined, { allowSalesOperator: true });
  const [row] = await db
    .select({ ...announcementColumns, readAt: announcementReads.readAt })
    .from(announcements)
    .leftJoin(
      announcementReads,
      and(
        eq(announcementReads.announcementId, announcements.id),
        eq(announcementReads.userId, actor.userId),
      ),
    )
    .where(and(eq(announcements.id, announcementId), eq(announcements.businessId, businessId)))
    .limit(1);
  if (!row) throw new Error("Not found: announcement not found");

  const canManage =
    (ANNOUNCEMENT_PUBLISHER_ROLES as readonly string[]).includes(membership.role);
  let readCount: number | null = null;
  if (canManage) {
    const [counted] = await db
      .select({ n: sql<number>`count(*)::int` })
      .from(announcementReads)
      .where(eq(announcementReads.announcementId, announcementId));
    readCount = counted?.n ?? 0;
  }
  const { readAt, ...announcement } = row;
  return { announcement: { ...announcement, readByMe: readAt !== null }, canManage, readCount };
}

export interface PublishAnnouncementInput {
  businessId: string;
  title: string;
  body: string;
  priority: AnnouncementPriority;
  clientRequestId: string;
}

export async function publishAnnouncement(actor: AuthenticatedContext, input: PublishAnnouncementInput) {
  await requireBusinessRole(actor, input.businessId, ANNOUNCEMENT_PUBLISHER_ROLES);

  return db.transaction(async (tx) => {
    const [existing] = await tx
      .select(announcementColumns)
      .from(announcements)
      .where(
        and(
          eq(announcements.businessId, input.businessId),
          eq(announcements.clientRequestId, input.clientRequestId),
        ),
      )
      .limit(1);
    if (existing) {
      if (existing.authorUserId !== actor.userId) {
        throw new Error("Conflict: this request id was already used");
      }
      return { idempotent: true, announcement: existing };
    }

    const [created] = await tx
      .insert(announcements)
      .values({
        businessId: input.businessId,
        title: input.title.trim(),
        body: input.body.trim(),
        priority: input.priority,
        authorUserId: actor.userId,
        clientRequestId: input.clientRequestId,
      })
      .returning(announcementColumns);

    // The author has seen their own announcement; everyone else is notified.
    await tx.insert(announcementReads).values({
      announcementId: created.id,
      businessId: input.businessId,
      userId: actor.userId,
    });

    const recipients = await tx
      .select({ userId: businessMembers.userId })
      .from(businessMembers)
      .where(
        and(
          eq(businessMembers.businessId, input.businessId),
          eq(businessMembers.status, "active"),
          ne(businessMembers.userId, actor.userId),
        ),
      );
    if (recipients.length > 0) {
      await tx.insert(notifications).values(
        recipients.map((r) => ({
          businessId: input.businessId,
          recipientUserId: r.userId,
          kind: "announcement",
          title: created.title,
          body: created.priority === "normal" ? null : `Marked ${created.priority}`,
          linkType: "announcement",
          linkId: created.id,
        })),
      );
    }

    await writeAuditLog(
      actor,
      {
        businessId: input.businessId,
        action: "announcement.published",
        entityType: "announcement",
        entityId: created.id,
        newValues: { priority: created.priority },
      },
      tx,
    );

    return { idempotent: false, announcement: created };
  });
}

export interface UpdateAnnouncementInput {
  businessId: string;
  announcementId: string;
  title?: string;
  body?: string;
  priority?: AnnouncementPriority;
  archived?: boolean;
}

export async function updateAnnouncement(actor: AuthenticatedContext, input: UpdateAnnouncementInput) {
  await requireBusinessRole(actor, input.businessId, ANNOUNCEMENT_PUBLISHER_ROLES);

  return db.transaction(async (tx) => {
    const [current] = await tx
      .select(announcementColumns)
      .from(announcements)
      .where(
        and(
          eq(announcements.id, input.announcementId),
          eq(announcements.businessId, input.businessId),
        ),
      )
      .for("update")
      .limit(1);
    if (!current) throw new Error("Not found: announcement not found");

    const changes: Partial<typeof announcements.$inferInsert> = { updatedAt: new Date() };
    if (input.title !== undefined) changes.title = input.title.trim();
    if (input.body !== undefined) changes.body = input.body.trim();
    if (input.priority !== undefined) changes.priority = input.priority;
    if (input.archived !== undefined) changes.archivedAt = input.archived ? new Date() : null;

    const [updated] = await tx
      .update(announcements)
      .set(changes)
      .where(eq(announcements.id, input.announcementId))
      .returning(announcementColumns);

    await writeAuditLog(
      actor,
      {
        businessId: input.businessId,
        action: input.archived ? "announcement.archived" : "announcement.updated",
        entityType: "announcement",
        entityId: input.announcementId,
        oldValues: { title: current.title, priority: current.priority },
        newValues: { title: updated.title, priority: updated.priority },
      },
      tx,
    );

    return { announcement: updated };
  });
}

export async function markAnnouncementRead(
  actor: AuthenticatedContext,
  businessId: string,
  announcementId: string,
) {
  await requireActiveMember(actor, businessId, undefined, { allowSalesOperator: true });
  const [found] = await db
    .select({ id: announcements.id })
    .from(announcements)
    .where(and(eq(announcements.id, announcementId), eq(announcements.businessId, businessId)))
    .limit(1);
  if (!found) throw new Error("Not found: announcement not found");

  await db
    .insert(announcementReads)
    .values({ announcementId, businessId, userId: actor.userId })
    .onConflictDoNothing();
  // Reading the announcement also clears its notification.
  await db
    .update(notifications)
    .set({ readAt: new Date() })
    .where(
      and(
        eq(notifications.businessId, businessId),
        eq(notifications.recipientUserId, actor.userId),
        eq(notifications.linkType, "announcement"),
        eq(notifications.linkId, announcementId),
        isNull(notifications.readAt),
      ),
    );
  return { ok: true };
}

// ---------------------------------------------------------------------------
// Notifications
// ---------------------------------------------------------------------------

export async function listNotifications(actor: AuthenticatedContext, businessId: string) {
  await requireActiveMember(actor, businessId, undefined, { allowSalesOperator: true });
  const rows = await db
    .select({
      id: notifications.id,
      kind: notifications.kind,
      title: notifications.title,
      body: notifications.body,
      linkType: notifications.linkType,
      linkId: notifications.linkId,
      createdAt: notifications.createdAt,
      readAt: notifications.readAt,
    })
    .from(notifications)
    .where(
      and(eq(notifications.businessId, businessId), eq(notifications.recipientUserId, actor.userId)),
    )
    .orderBy(desc(notifications.createdAt))
    .limit(100);
  const [unread] = await db
    .select({ n: sql<number>`count(*)::int` })
    .from(notifications)
    .where(
      and(
        eq(notifications.businessId, businessId),
        eq(notifications.recipientUserId, actor.userId),
        isNull(notifications.readAt),
      ),
    );
  return { notifications: rows, unreadCount: unread?.n ?? 0 };
}

/** Marks the given notifications read, or every unread one when no ids are given. */
export async function markNotificationsRead(
  actor: AuthenticatedContext,
  businessId: string,
  ids?: string[],
) {
  await requireActiveMember(actor, businessId, undefined, { allowSalesOperator: true });
  const updated = await db
    .update(notifications)
    .set({ readAt: new Date() })
    .where(
      and(
        eq(notifications.businessId, businessId),
        eq(notifications.recipientUserId, actor.userId),
        isNull(notifications.readAt),
        ids ? inArray(notifications.id, ids) : undefined,
      ),
    )
    .returning({ id: notifications.id });
  return { updated: updated.length };
}
