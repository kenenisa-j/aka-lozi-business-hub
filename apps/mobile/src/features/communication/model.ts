/** Messages, announcements and notifications: shapes and parsers. */

type Rec = Record<string, unknown>;

function invalid(what: string): Error {
  const error = new Error(`AKA LOZI sent an unexpected ${what} response.`);
  error.name = "InvalidPayloadError";
  return error;
}
const isRecord = (v: unknown): v is Rec => typeof v === "object" && v !== null && !Array.isArray(v);
const str = (r: Rec, k: string, what: string): string => {
  const v = r[k];
  if (typeof v !== "string") throw invalid(what);
  return v;
};
const optStr = (r: Rec, k: string): string | null =>
  typeof r[k] === "string" ? (r[k] as string) : null;

// ------------------------------------------------------------ conversations

export type ConversationKind = "direct" | "group";

export interface LastMessage {
  id: string;
  senderUserId: string;
  body: string;
  createdAt: string;
}

export interface Conversation {
  id: string;
  kind: ConversationKind;
  title: string | null;
  createdAt: string;
  lastMessageAt: string | null;
  participantUserIds: string[];
  unreadCount: number;
  lastMessage: LastMessage | null;
}

export function parseConversationList(payload: unknown): Conversation[] {
  if (!isRecord(payload) || !Array.isArray(payload.conversations)) {
    throw invalid("conversation list");
  }
  return payload.conversations.map((raw): Conversation => {
    if (!isRecord(raw)) throw invalid("conversation");
    const kind = str(raw, "kind", "conversation");
    if (kind !== "direct" && kind !== "group") throw invalid("conversation");
    const last = isRecord(raw.lastMessage)
      ? {
          id: str(raw.lastMessage, "id", "message"),
          senderUserId: str(raw.lastMessage, "senderUserId", "message"),
          body: str(raw.lastMessage, "body", "message"),
          createdAt: str(raw.lastMessage, "createdAt", "message"),
        }
      : null;
    return {
      id: str(raw, "id", "conversation"),
      kind,
      title: optStr(raw, "title"),
      createdAt: str(raw, "createdAt", "conversation"),
      lastMessageAt: optStr(raw, "lastMessageAt"),
      participantUserIds: Array.isArray(raw.participantUserIds)
        ? raw.participantUserIds.filter((v): v is string => typeof v === "string")
        : [],
      unreadCount: typeof raw.unreadCount === "number" ? raw.unreadCount : 0,
      lastMessage: last,
    };
  });
}

export interface ConversationDetails {
  id: string;
  kind: ConversationKind;
  title: string | null;
  createdByUserId: string;
  createdAt: string;
  participants: { userId: string; lastReadAt: string | null }[];
}

export function parseConversationDetails(payload: unknown): ConversationDetails {
  if (!isRecord(payload) || !isRecord(payload.conversation)) throw invalid("conversation");
  const c = payload.conversation;
  const kind = str(c, "kind", "conversation");
  if (kind !== "direct" && kind !== "group") throw invalid("conversation");
  const people = Array.isArray(payload.participants) ? payload.participants : [];
  return {
    id: str(c, "id", "conversation"),
    kind,
    title: optStr(c, "title"),
    createdByUserId: str(c, "createdByUserId", "conversation"),
    createdAt: str(c, "createdAt", "conversation"),
    participants: people.filter(isRecord).map((p) => ({
      userId: str(p, "userId", "participant"),
      lastReadAt: optStr(p, "lastReadAt"),
    })),
  };
}

// ------------------------------------------------------------ messages

export interface ChatMessage {
  id: string;
  clientMessageId: string;
  senderUserId: string;
  body: string;
  createdAt: string;
}

export interface MessageThread {
  messages: ChatMessage[];
  readReceipts: { userId: string; lastReadAt: string | null }[];
}

export function parseChatMessage(raw: unknown): ChatMessage {
  if (!isRecord(raw)) throw invalid("message");
  return {
    id: str(raw, "id", "message"),
    clientMessageId: str(raw, "clientMessageId", "message"),
    senderUserId: str(raw, "senderUserId", "message"),
    body: str(raw, "body", "message"),
    createdAt: str(raw, "createdAt", "message"),
  };
}

export function parseMessageThread(payload: unknown): MessageThread {
  if (!isRecord(payload) || !Array.isArray(payload.messages)) throw invalid("message list");
  const receipts = Array.isArray(payload.readReceipts) ? payload.readReceipts : [];
  return {
    messages: payload.messages.map(parseChatMessage),
    readReceipts: receipts.filter(isRecord).map((r) => ({
      userId: str(r, "userId", "read receipt"),
      lastReadAt: optStr(r, "lastReadAt"),
    })),
  };
}

// ------------------------------------------------------------ announcements

export const ANNOUNCEMENT_PRIORITIES = ["normal", "important", "urgent"] as const;
export type AnnouncementPriority = (typeof ANNOUNCEMENT_PRIORITIES)[number];

export interface Announcement {
  id: string;
  title: string;
  body: string;
  priority: AnnouncementPriority;
  authorUserId: string;
  createdAt: string;
  updatedAt: string;
  readByMe: boolean;
}

function parseAnnouncementRecord(raw: unknown): Announcement {
  if (!isRecord(raw)) throw invalid("announcement");
  const priority = str(raw, "priority", "announcement") as AnnouncementPriority;
  if (!ANNOUNCEMENT_PRIORITIES.includes(priority)) throw invalid("announcement");
  return {
    id: str(raw, "id", "announcement"),
    title: str(raw, "title", "announcement"),
    body: str(raw, "body", "announcement"),
    priority,
    authorUserId: str(raw, "authorUserId", "announcement"),
    createdAt: str(raw, "createdAt", "announcement"),
    updatedAt: str(raw, "updatedAt", "announcement"),
    readByMe: raw.readByMe === true,
  };
}

export function parseAnnouncementList(payload: unknown): Announcement[] {
  if (!isRecord(payload) || !Array.isArray(payload.announcements)) {
    throw invalid("announcement list");
  }
  return payload.announcements.map(parseAnnouncementRecord);
}

export interface AnnouncementDetails {
  announcement: Announcement;
  canManage: boolean;
  readCount: number | null;
}

export function parseAnnouncementDetails(payload: unknown): AnnouncementDetails {
  if (!isRecord(payload)) throw invalid("announcement");
  return {
    announcement: parseAnnouncementRecord(payload.announcement),
    canManage: payload.canManage === true,
    readCount: typeof payload.readCount === "number" ? payload.readCount : null,
  };
}

// ------------------------------------------------------------ notifications

export interface AppNotification {
  id: string;
  kind: "announcement" | "system";
  title: string;
  body: string | null;
  linkType: string | null;
  linkId: string | null;
  createdAt: string;
  readAt: string | null;
}

export interface NotificationList {
  notifications: AppNotification[];
  unreadCount: number;
}

export function parseNotificationList(payload: unknown): NotificationList {
  if (!isRecord(payload) || !Array.isArray(payload.notifications)) {
    throw invalid("notification list");
  }
  return {
    unreadCount: typeof payload.unreadCount === "number" ? payload.unreadCount : 0,
    notifications: payload.notifications.map((raw): AppNotification => {
      if (!isRecord(raw)) throw invalid("notification");
      const kind = str(raw, "kind", "notification");
      return {
        id: str(raw, "id", "notification"),
        kind: kind === "announcement" ? "announcement" : "system",
        title: str(raw, "title", "notification"),
        body: optStr(raw, "body"),
        linkType: optStr(raw, "linkType"),
        linkId: optStr(raw, "linkId"),
        createdAt: str(raw, "createdAt", "notification"),
        readAt: optStr(raw, "readAt"),
      };
    }),
  };
}

// ------------------------------------------------------------ presentation helpers

export const PRIORITY_LABELS: Record<AnnouncementPriority, string> = {
  normal: "Normal",
  important: "Important",
  urgent: "Urgent",
};

/** Title for a conversation: its group name, or the other person's name. */
export function conversationTitle(
  conversation: Pick<Conversation, "kind" | "title" | "participantUserIds">,
  currentUserId: string | null,
  nameOf: (userId: string) => string,
): string {
  if (conversation.kind === "group" && conversation.title) return conversation.title;
  const others = conversation.participantUserIds.filter((id) => id !== currentUserId);
  if (others.length === 0) return "Conversation";
  if (conversation.kind === "direct") return nameOf(others[0] as string);
  // Group chats list everyone including the viewer, so no name reads as "the sender".
  const names = others.map(nameOf);
  const shown = names.length > 3 ? `${names.slice(0, 3).join(", ")} +${names.length - 3}` : names.join(", ");
  return `You, ${shown}`;
}

/** "Seen" only when every other person has opened the chat after this message. */
export function isSeenByEveryone(
  message: Pick<ChatMessage, "createdAt">,
  receipts: MessageThread["readReceipts"],
): boolean {
  if (receipts.length === 0) return false;
  const sent = new Date(message.createdAt).getTime();
  return receipts.every(
    (r) => r.lastReadAt !== null && new Date(r.lastReadAt).getTime() >= sent,
  );
}

export function filterBySearch<T>(
  items: readonly T[],
  query: string,
  text: (item: T) => string,
): T[] {
  const needle = query.trim().toLowerCase();
  if (!needle) return [...items];
  return items.filter((item) => text(item).toLowerCase().includes(needle));
}
