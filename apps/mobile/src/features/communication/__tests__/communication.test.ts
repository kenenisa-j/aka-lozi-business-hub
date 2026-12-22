import {
  actionItemsFromInbox,
  contactableMembers,
  formatRelativeTime,
  initials,
} from "@/features/communication/communication";

describe("communication helpers", () => {
  const now = new Date("2026-12-17T12:00:00.000Z");

  it("formats relative times without inventing future events", () => {
    expect(formatRelativeTime("2026-12-17T11:59:30.000Z", now)).toBe("just now");
    expect(formatRelativeTime("2026-12-17T11:55:00.000Z", now)).toBe("5m ago");
    expect(formatRelativeTime("2026-12-17T09:00:00.000Z", now)).toBe("3h ago");
    expect(formatRelativeTime("2026-12-15T12:00:00.000Z", now)).toBe("2d ago");
    expect(formatRelativeTime("2026-12-01T12:00:00.000Z", now)).toBe("1 Dec 2026");
    expect(formatRelativeTime(null, now)).toBe("—");
  });

  it("derives action items only from real approval inbox rows", () => {
    expect(actionItemsFromInbox([])).toEqual([]);
    const [item] = actionItemsFromInbox([
      {
        approvalId: "a1",
        expenseId: "e1",
        referenceNumber: "EXP-1",
        description: "Office lunch",
        amount: "1200.00",
        currency: "ETB",
        submittedAt: "2026-12-17T09:00:00.000Z",
      },
    ]);
    expect(item).toMatchObject({
      key: "a1",
      expenseId: "e1",
      description: "Office lunch · EXP-1",
      amount: "1200.00",
    });
  });

  it("lists other real members by name and builds initials", () => {
    const members = contactableMembers(
      [
        { userId: "me", fullName: "Kenenisa Jaleto", role: "partner" },
        { userId: "b", fullName: "Abdurahman Kero", role: "partner" },
        { userId: "c", fullName: "Abdisa", role: "partner" },
      ],
      "me",
    );
    expect(members.map((m) => m.userId)).toEqual(["c", "b"]);
    expect(initials("Abdurahman Kero")).toBe("AK");
    expect(initials("Abdisa")).toBe("A");
  });
});
