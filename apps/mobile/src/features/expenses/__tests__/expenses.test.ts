import { ApiClientError } from "@/services/api-client";
import { isPositiveMoney, normalizeAmountInput, sumMoney } from "@/lib/decimal";
import { createExpenseDraftStore } from "@/features/expenses/draft-store";
import type { ExpensesApi } from "@/features/expenses/expenses-api";
import {
  parseApprovalRounds,
  parseCategoryList,
  parseExpenseList,
  parseSubmitResult,
} from "@/features/expenses/parsers";
import {
  canEditExpense,
  canSubmitExpenses,
  categoryIcon,
  matchesFilter,
} from "@/features/expenses/presentation";
import { changedFields, saveExpenseDraft } from "@/features/expenses/submit-pipeline";
import {
  describeExpenseError,
  expenseFieldErrorsFromServer,
  isValidIsoDate,
  suggestReferenceNumber,
  validateExpenseForm,
} from "@/features/expenses/validation";
import type { Expense } from "@/types/expenses";

/** Shapes mirror the backend rows (drizzle `select()` of `expenses`). */
function expenseRow(overrides: Partial<Expense> = {}): Expense {
  return {
    id: "exp-1",
    referenceNumber: "EXP-1",
    description: "Office lunch",
    categoryId: "cat-1",
    amount: "1200.00",
    currency: "ETB",
    expenseDate: "2026-12-16",
    createdByUserId: "user-1",
    status: "draft",
    paymentStatus: "unpaid",
    fundingTreatment: null,
    revisionNumber: 1,
    createdAt: "2026-12-16T09:00:00.000Z",
    updatedAt: "2026-12-16T09:00:00.000Z",
    ...overrides,
  };
}

describe("decimal money", () => {
  it("sums exactly without floating point drift", () => {
    expect(sumMoney(["0.10", "0.20"])).toBe("0.30");
    expect(sumMoney(["1200.00", "2500.5", "3200"])).toBe("6900.50");
    expect(sumMoney(["9999999999999999.99", "0.01"])).toBe("10000000000000000.00");
    expect(sumMoney([])).toBe("0.00");
    expect(sumMoney(["abc"])).toBeNull();
  });

  it("normalizes and validates amounts like the backend", () => {
    expect(normalizeAmountInput(" 1,200.50 ")).toBe("1200.50");
    expect(isPositiveMoney("1200.50")).toBe(true);
    expect(isPositiveMoney("0.00")).toBe(false);
    expect(isPositiveMoney("1.234")).toBe(false);
    expect(isPositiveMoney("-5")).toBe(false);
  });
});

describe("expense parsers", () => {
  it("parses the expense list with decimal strings intact", () => {
    const [expense] = parseExpenseList({ expenses: [expenseRow()] });
    expect(expense?.amount).toBe("1200.00");
    expect(expense?.status).toBe("draft");
  });

  it("rejects unknown statuses and malformed payloads", () => {
    expect(() => parseExpenseList({ expenses: [expenseRow({ status: "paid" as never })] })).toThrow(
      "Unexpected expense data",
    );
    expect(() => parseExpenseList({ items: [] })).toThrow();
  });

  it("parses categories and approval history", () => {
    expect(
      parseCategoryList({
        categories: [{ id: "c", name: "Meals", description: null, isActive: true }],
      }),
    ).toEqual([{ id: "c", name: "Meals", description: null, isActive: true }]);

    const [round] = parseApprovalRounds({
      approvalRounds: [
        {
          id: "r1",
          revisionNumber: 2,
          status: "pending",
          fundingTreatment: "company_funds",
          submittedByUserId: "user-1",
          submittedAt: "2026-12-16T10:00:00.000Z",
          completedAt: null,
          approvals: [
            { founderUserId: "user-1", decision: "approved", comment: null, decidedAt: null },
          ],
          allocations: [
            { founderUserId: "user-1", founderNameSnapshot: "K", allocationAmount: "400.00" },
          ],
        },
      ],
    });
    expect(round?.approvals[0]?.decision).toBe("approved");
    expect(round?.allocations[0]?.allocationAmount).toBe("400.00");
  });

  it("parses the submit result including idempotent replays", () => {
    expect(
      parseSubmitResult({
        approvalRound: { id: "r1", status: "pending", revisionNumber: 1 },
        idempotent: true,
      }),
    ).toEqual({
      approvalRoundId: "r1",
      approvalRoundStatus: "pending",
      revisionNumber: 1,
      idempotent: true,
    });
  });
});

describe("expense validation", () => {
  const valid = {
    referenceNumber: "EXP-1",
    description: "Lunch",
    amount: "1,200",
    expenseDate: "2026-12-16",
  };

  it("accepts a complete form", () => {
    expect(validateExpenseForm(valid, "cat-1")).toEqual({});
  });

  it("reports each missing or invalid field", () => {
    const errors = validateExpenseForm(
      { referenceNumber: "", description: " ", amount: "0", expenseDate: "2026-02-30" },
      null,
    );
    expect(Object.keys(errors).sort()).toEqual(
      ["amount", "categoryId", "description", "expenseDate", "referenceNumber"].sort(),
    );
  });

  it("validates real calendar dates", () => {
    expect(isValidIsoDate("2024-02-29")).toBe(true);
    expect(isValidIsoDate("2026-02-29")).toBe(false);
    expect(isValidIsoDate("16/12/2026")).toBe(false);
  });

  it("suggests a reference within the backend length limit", () => {
    const ref = suggestReferenceNumber(new Date(2026, 11, 17));
    expect(ref).toMatch(/^EXP-20261217-[A-Z2-9]{4}$/);
  });

  it("maps v1 zod field errors and backend conflict messages", () => {
    const validation = new ApiClientError("Request validation failed", "BAD_REQUEST", 400, {
      details: { fieldErrors: { amount: ["Amount must use up to 2 decimal places"] } },
    });
    expect(expenseFieldErrorsFromServer(validation)).toEqual({
      amount: "Amount must use up to 2 decimal places",
    });

    const conflict = new ApiClientError(
      "Conflict: expense reference number already exists",
      "CONFLICT",
      409,
    );
    expect(describeExpenseError(conflict)).toBe("Expense reference number already exists");

    const founders = new ApiClientError(
      "Conflict: the expense creator and exactly three active one-share partners are required",
      "CONFLICT",
      409,
    );
    expect(describeExpenseError(founders)).toMatch(/exactly three active founding partners/);
  });
});

describe("filters and permissions", () => {
  it("maps filters onto backend statuses", () => {
    expect(matchesFilter("pending_approval", "pending")).toBe(true);
    expect(matchesFilter("posted", "approved")).toBe(true);
    expect(matchesFilter("draft", "approved")).toBe(false);
    expect(matchesFilter("voided", "all")).toBe(true);
  });

  it("limits editing to drafts and rejected expenses for create-capable roles", () => {
    expect(canEditExpense(expenseRow(), "manager", "x")).toBe(true);
    expect(canEditExpense(expenseRow({ status: "rejected" }), "partner", "x")).toBe(true);
    expect(canEditExpense(expenseRow({ status: "approved" }), "partner", "user-1")).toBe(false);
    expect(canEditExpense(expenseRow(), "accountant", "user-1")).toBe(false);
    expect(canSubmitExpenses("partner")).toBe(true);
    expect(canSubmitExpenses("manager")).toBe(false);
  });

  it("chooses icons from real category names", () => {
    expect(categoryIcon("Meals & Entertainment")).toBe("restaurant");
    expect(categoryIcon("Travel & Transportation")).toBe("airplane");
    expect(categoryIcon("Something else")).toBe("ellipsis-horizontal");
  });
});

describe("save & submit pipeline", () => {
  function setup() {
    const store = createExpenseDraftStore();
    store.startNew("biz-1", new Date(2026, 11, 17));
    store.setValues({ description: "Lunch", amount: "1,200", expenseDate: "2026-12-16" });
    store.setCategory({ id: "cat-1", name: "Meals" });
    // Minimal in-memory model of the server row, so responses echo real state.
    let row: Expense | null = null;
    const api = {
      create: jest.fn(async (fields: Partial<Expense>) => {
        row = expenseRow({ ...fields });
        return row;
      }),
      update: jest.fn(async (_id: string, changes: Partial<Expense>) => {
        row = { ...(row ?? expenseRow()), ...changes, revisionNumber: (row?.revisionNumber ?? 1) + 1 };
        return row;
      }),
      get: jest.fn(async () => row ?? expenseRow()),
      setFundingTreatment: jest.fn(async (_id: string, fundingTreatment: Expense["fundingTreatment"]) => {
        row = { ...(row ?? expenseRow()), fundingTreatment };
        return row;
      }),
      uploadReceipt: jest.fn(async () => ({})),
      submit: jest.fn(async () => ({
        approvalRoundId: "r1",
        approvalRoundStatus: "pending" as const,
        revisionNumber: 1,
        idempotent: false,
      })),
    } as unknown as jest.Mocked<ExpensesApi>;
    return { store, api };
  }

  it("creates, sets funding and submits with an idempotency key", async () => {
    const { store, api } = setup();
    store.setFundingTreatment("company_funds");

    const result = await saveExpenseDraft(api, store, { submit: true });

    expect(api.create).toHaveBeenCalledWith(
      expect.objectContaining({ amount: "1200", categoryId: "cat-1", description: "Lunch" }),
    );
    expect(api.setFundingTreatment).toHaveBeenCalledWith("exp-1", "company_funds");
    expect(api.submit).toHaveBeenCalledWith("exp-1", expect.stringMatching(/^mobile-/));
    expect(result.kind).toBe("submitted");
  });

  it("sends receipt photos before submitting and never sends one twice", async () => {
    const { store, api } = setup();
    store.setFundingTreatment("company_funds");
    const photo = (id: string) => ({
      clientUploadId: id,
      localUri: `file:///receipts/${id}.jpg`,
      fileName: `${id}.jpg`,
      contentType: "image/jpeg" as const,
      sizeBytes: 1000,
      uploaded: false,
    });
    store.addReceipt(photo("a"));
    store.addReceipt(photo("b"));
    api.uploadReceipt.mockRejectedValueOnce(
      new ApiClientError("Network request failed", "NETWORK_ERROR", null),
    );

    await expect(saveExpenseDraft(api, store, { submit: true })).rejects.toThrow();
    expect(api.submit).not.toHaveBeenCalled();

    await saveExpenseDraft(api, store, { submit: true });
    const sent = api.uploadReceipt.mock.calls.map((call) => call[1].clientUploadId);
    expect(sent).toEqual(["a", "a", "b"]);
    expect(store.get()?.receipts?.every((r) => r.uploaded)).toBe(true);
    expect(api.create).toHaveBeenCalledTimes(1);
    expect(api.submit).toHaveBeenCalledTimes(1);
  });

  it("never creates a duplicate when retrying after a failed submit", async () => {
    const { store, api } = setup();
    store.setFundingTreatment("company_funds");
    api.submit.mockRejectedValueOnce(
      new ApiClientError("Network request failed", "NETWORK_ERROR", null),
    );

    await expect(saveExpenseDraft(api, store, { submit: true })).rejects.toThrow();
    const firstKey = store.get()?.submitKey;
    await saveExpenseDraft(api, store, { submit: true });

    expect(api.create).toHaveBeenCalledTimes(1);
    expect(api.setFundingTreatment).toHaveBeenCalledTimes(1);
    // Nothing changed between attempts, so the same idempotency key is reused.
    expect(api.submit.mock.calls[1]?.[1]).toBe(firstKey);
  });

  it("patches only changed fields when editing and issues a new key", async () => {
    const { store, api } = setup();
    store.startEdit("biz-1", expenseRow({ status: "rejected", fundingTreatment: "company_funds" }), "Meals");
    store.setValues({ description: "Team lunch" });

    expect(changedFields(store.get()!)).toEqual({ description: "Team lunch" });
    await saveExpenseDraft(api, store, { submit: false });

    expect(api.update).toHaveBeenCalledWith("exp-1", { description: "Team lunch" });
    expect(api.create).not.toHaveBeenCalled();
    expect(api.submit).not.toHaveBeenCalled();
  });

  it("refuses to submit without a funding treatment", async () => {
    const { store, api } = setup();
    await expect(saveExpenseDraft(api, store, { submit: true })).rejects.toThrow(
      "Choose how this expense was funded",
    );
    expect(api.submit).not.toHaveBeenCalled();
  });
});
