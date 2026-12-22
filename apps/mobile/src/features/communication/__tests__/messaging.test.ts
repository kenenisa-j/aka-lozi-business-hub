import {
  conversationTitle,
  filterBySearch,
  isSeenByEveryone,
  parseAnnouncementDetails,
  parseAnnouncementList,
  parseConversationList,
  parseMessageThread,
  parseNotificationList,
} from "@/features/communication/model";
import { newClientId } from "@/features/communication/api";
import { validateAnnouncement } from "@/features/communication/AnnouncementForm";

const names: Record<string, string> = { a: "Abdisa", b: "Beza", c: "Chala", d: "Dawit", e: "Eden" };
const nameOf = (id: string) => names[id] ?? "A team member";

describe("conversation parsing", () => {
  it("parses conversations with last message and unread count", () => {
    const list = parseConversationList({
      conversations: [
        {
          id: "c1",
          kind: "direct",
          title: null,
          createdAt: "2026-12-17T10:00:00Z",
          lastMessageAt: "2026-12-17T11:00:00Z",
          participantUserIds: ["a", "b"],
          unreadCount: 2,
          lastMessage: { id: "m1", senderUserId: "b", body: "Hi", createdAt: "2026-12-17T11:00:00Z" },
        },
      ],
    });
    expect(list[0]?.unreadCount).toBe(2);
    expect(list[0]?.lastMessage?.body).toBe("Hi");
  });

  it("rejects an unknown conversation kind and bad payloads", () => {
    expect(() =>
      parseConversationList({ conversations: [{ id: "x", kind: "channel", createdAt: "t" }] }),
    ).toThrow();
    expect(() => parseConversationList({})).toThrow();
  });

  it("titles a direct chat by the other person and a group by name or members", () => {
    expect(
      conversationTitle({ kind: "direct", title: null, participantUserIds: ["a", "b"] }, "a", nameOf),
    ).toBe("Beza");
    expect(
      conversationTitle({ kind: "group", title: "Buying", participantUserIds: ["a", "b", "c"] }, "a", nameOf),
    ).toBe("Buying");
    expect(
      conversationTitle({ kind: "group", title: null, participantUserIds: ["a", "b", "c"] }, "a", nameOf),
    ).toBe("You, Beza, Chala");
    expect(
      conversationTitle(
        { kind: "group", title: null, participantUserIds: ["a", "b", "c", "d", "e"] },
        "a",
        nameOf,
      ),
    ).toBe("You, Beza, Chala, Dawit +1");
  });
});

describe("messages", () => {
  it("parses a thread with read receipts", () => {
    const thread = parseMessageThread({
      messages: [
        { id: "m1", clientMessageId: "q1", senderUserId: "a", body: "Hello", createdAt: "2026-12-17T10:00:00Z" },
      ],
      readReceipts: [{ userId: "b", lastReadAt: "2026-12-17T10:05:00Z" }],
    });
    expect(thread.messages).toHaveLength(1);
    expect(thread.readReceipts[0]?.userId).toBe("b");
  });

  it("only says Seen when everyone else has read past the message", () => {
    const message = { createdAt: "2026-12-17T10:00:00Z" };
    expect(isSeenByEveryone(message, [])).toBe(false);
    expect(isSeenByEveryone(message, [{ userId: "b", lastReadAt: null }])).toBe(false);
    expect(isSeenByEveryone(message, [{ userId: "b", lastReadAt: "2026-12-17T09:59:00Z" }])).toBe(false);
    expect(isSeenByEveryone(message, [{ userId: "b", lastReadAt: "2026-12-17T10:01:00Z" }])).toBe(true);
    expect(
      isSeenByEveryone(message, [
        { userId: "b", lastReadAt: "2026-12-17T10:01:00Z" },
        { userId: "c", lastReadAt: null },
      ]),
    ).toBe(false);
  });

  it("generates valid, distinct UUIDs for message ids", () => {
    const a = newClientId();
    const b = newClientId();
    expect(a).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
    expect(a).not.toBe(b);
  });

  it("searches case-insensitively and returns everything for an empty query", () => {
    const rows = [{ t: "Fuel order" }, { t: "Payroll" }];
    expect(filterBySearch(rows, "FUEL", (r) => r.t)).toHaveLength(1);
    expect(filterBySearch(rows, "  ", (r) => r.t)).toHaveLength(2);
  });
});

describe("announcements", () => {
  const base = {
    id: "n1",
    title: "Holiday",
    body: "Closed Friday",
    priority: "important",
    authorUserId: "a",
    createdAt: "2026-12-17T10:00:00Z",
    updatedAt: "2026-12-17T10:00:00Z",
    readByMe: false,
  };

  it("parses the list and the details with publisher-only fields", () => {
    expect(parseAnnouncementList({ announcements: [base] })[0]?.priority).toBe("important");
    const details = parseAnnouncementDetails({ announcement: base, canManage: true, readCount: 2 });
    expect(details.canManage).toBe(true);
    expect(details.readCount).toBe(2);
    expect(parseAnnouncementDetails({ announcement: base }).readCount).toBeNull();
  });

  it("rejects an unknown priority", () => {
    expect(() => parseAnnouncementList({ announcements: [{ ...base, priority: "critical" }] })).toThrow();
  });

  it("validates the form", () => {
    expect(validateAnnouncement({ title: " ", body: "x", priority: "normal" }).title).toBeDefined();
    expect(validateAnnouncement({ title: "x", body: "", priority: "normal" }).body).toBeDefined();
    expect(validateAnnouncement({ title: "x", body: "y", priority: "urgent" })).toEqual({});
  });
});

describe("notifications", () => {
  it("parses read and unread notifications", () => {
    const list = parseNotificationList({
      unreadCount: 1,
      notifications: [
        { id: "1", kind: "announcement", title: "Holiday", body: null, linkType: "announcement", linkId: "n1", createdAt: "t", readAt: null },
        { id: "2", kind: "system", title: "Note", body: "b", linkType: null, linkId: null, createdAt: "t", readAt: "t2" },
      ],
    });
    expect(list.unreadCount).toBe(1);
    expect(list.notifications[0]?.readAt).toBeNull();
    expect(list.notifications[1]?.readAt).toBe("t2");
  });
});
