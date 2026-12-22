import { ApiClientError } from "@/services/api-client";
import type { AuthorizedRequest } from "@/features/expenses/expenses-api";
import { businessBase, sendOrQueue } from "@/features/procurement/api";
import type { AnnouncementPriority } from "@/features/communication/model";

export const communicationPaths = {
  conversations: (b: string) => `${businessBase(b)}/conversations`,
  conversation: (b: string, id: string) =>
    `${businessBase(b)}/conversations/${encodeURIComponent(id)}`,
  messages: (b: string, id: string) =>
    `${businessBase(b)}/conversations/${encodeURIComponent(id)}/messages`,
  conversationRead: (b: string, id: string) =>
    `${businessBase(b)}/conversations/${encodeURIComponent(id)}/read`,
  announcements: (b: string) => `${businessBase(b)}/announcements`,
  announcement: (b: string, id: string) =>
    `${businessBase(b)}/announcements/${encodeURIComponent(id)}`,
  announcementRead: (b: string, id: string) =>
    `${businessBase(b)}/announcements/${encodeURIComponent(id)}/read`,
  notifications: (b: string) => `${businessBase(b)}/notifications`,
  notificationsRead: (b: string) => `${businessBase(b)}/notifications/read`,
};

/** Tag used for chat messages waiting on this phone. */
export const MESSAGE_TAG = "message.send";
export const ANNOUNCEMENT_TAG = "announcement.publish";

export function newClientId(): string {
  // RFC 4122 v4 from Math.random: fine for a de-duplication id (not a secret).
  return "xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx".replace(/[xy]/g, (c) => {
    const r = (Math.random() * 16) | 0;
    return (c === "x" ? r : (r & 0x3) | 0x8).toString(16);
  });
}

/** Sends a chat message now, or keeps it on this phone until it can be sent. */
export function sendChatMessage(
  request: AuthorizedRequest,
  input: { businessId: string; conversationId: string; body: string; clientMessageId: string; recipient: string },
) {
  return sendOrQueue(
    request,
    {
      businessId: input.businessId,
      method: "POST",
      path: communicationPaths.messages(input.businessId, input.conversationId),
      body: { clientMessageId: input.clientMessageId, body: input.body },
      idempotencyKey: input.clientMessageId,
      tag: MESSAGE_TAG,
      refId: input.conversationId,
    },
    { title: `Message to ${input.recipient}`, subtitle: input.body.slice(0, 60) },
  );
}

export function publishAnnouncementRequest(
  request: AuthorizedRequest,
  input: {
    businessId: string;
    title: string;
    body: string;
    priority: AnnouncementPriority;
    clientRequestId: string;
  },
) {
  return sendOrQueue(
    request,
    {
      businessId: input.businessId,
      method: "POST",
      path: communicationPaths.announcements(input.businessId),
      body: {
        clientRequestId: input.clientRequestId,
        title: input.title,
        body: input.body,
        priority: input.priority,
      },
      idempotencyKey: input.clientRequestId,
      tag: ANNOUNCEMENT_TAG,
      refId: null,
    },
    { title: "Announcement", subtitle: input.title.slice(0, 60) },
  );
}

export function editAnnouncementRequest(
  request: AuthorizedRequest,
  input: {
    businessId: string;
    announcementId: string;
    title?: string;
    body?: string;
    priority?: AnnouncementPriority;
    archived?: boolean;
    label: string;
  },
) {
  const { businessId, announcementId, label, ...changes } = input;
  return sendOrQueue(
    request,
    {
      businessId,
      method: "PATCH",
      path: communicationPaths.announcement(businessId, announcementId),
      body: changes,
      idempotencyKey: null,
      tag: ANNOUNCEMENT_TAG,
      refId: announcementId,
    },
    { title: "Announcement change", subtitle: label.slice(0, 60) },
  );
}

/** Starting a chat needs AKA LOZI to create it, so it is never queued. */
export async function startConversation(
  request: AuthorizedRequest,
  businessId: string,
  participantUserIds: string[],
  title: string | null,
): Promise<{ conversationId: string }> {
  const result = await request<{ conversationId: string }>(communicationPaths.conversations(businessId), {
    method: "POST",
    body: { participantUserIds, ...(title ? { title } : {}) },
  });
  return { conversationId: result.conversationId };
}

/** Best effort: marking something read never blocks the screen or gets queued. */
export function markRead(request: AuthorizedRequest, path: string, body: Record<string, unknown> = {}): void {
  request(path, { method: "POST", body }).catch(() => undefined);
}

export function describeCommunicationError(error: unknown): string {
  if (error instanceof ApiClientError) {
    if (error.isConnectivityError) {
      return "You're offline or AKA LOZI can't be reached. Check your connection and try again.";
    }
    if (error.status === 403) return "Your role doesn't allow this action.";
    if (error.status !== null && error.status >= 500) {
      return "AKA LOZI had a problem. Please try again shortly.";
    }
    if (error.status === 400) return "Some details are not valid. Check them and try again.";
    return error.message.replace(/^(Conflict|Forbidden|Not found):\s*/i, "");
  }
  return "Something went wrong. Please try again.";
}
