import { useSyncExternalStore } from "react";
import { normalizeAmountInput } from "@/lib/decimal";
import type { Expense, FundingTreatment } from "@/types/expenses";
import type { LocalReceipt } from "@/features/expenses/receipts";
import {
  suggestReferenceNumber,
  todayIsoDate,
  type ExpenseFormValues,
} from "@/features/expenses/validation";

/**
 * State for the create/edit → category → receipt → review journey
 * (Section 3, pages 10–13). The app-wide store is also saved on the phone
 * (offline/draft-persistence.ts) so typed data survives an app restart.
 * Nothing is sent until the user confirms on the review screen.
 */
export interface ExpenseDraft {
  businessId: string;
  /** Set when editing an existing expense, or once the draft is created on the server. */
  expenseId: string | null;
  /** Last values known to be saved on the server (for PATCH diffs). */
  saved: (ExpenseFormValues & { categoryId: string }) | null;
  savedFunding: FundingTreatment | null;
  values: ExpenseFormValues;
  category: { id: string; name: string } | null;
  fundingTreatment: FundingTreatment | null;
  /** Idempotency key of the last submit attempt (reused only for unchanged retries). */
  submitKey: string | null;
  /** Receipt photos saved on this phone; sent before the expense is submitted. */
  receipts?: LocalReceipt[];
}

type Listener = () => void;

export function createExpenseDraftStore() {
  let draft: ExpenseDraft | null = null;
  const listeners = new Set<Listener>();

  const emit = () => listeners.forEach((listener) => listener());
  const set = (next: ExpenseDraft | null) => {
    draft = next;
    emit();
  };
  const patch = (changes: Partial<ExpenseDraft>) => {
    if (draft) set({ ...draft, ...changes });
  };

  return {
    get: () => draft,
    subscribe(listener: Listener) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    startNew(businessId: string, now: Date = new Date()) {
      set({
        businessId,
        expenseId: null,
        saved: null,
        savedFunding: null,
        values: {
          referenceNumber: suggestReferenceNumber(now),
          description: "",
          amount: "",
          expenseDate: todayIsoDate(now),
        },
        category: null,
        fundingTreatment: null,
        submitKey: null,
      });
    },
    startEdit(businessId: string, expense: Expense, categoryName: string | null) {
      const values: ExpenseFormValues = {
        referenceNumber: expense.referenceNumber,
        description: expense.description,
        amount: expense.amount,
        expenseDate: expense.expenseDate,
      };
      set({
        businessId,
        expenseId: expense.id,
        saved: { ...values, categoryId: expense.categoryId },
        savedFunding: expense.fundingTreatment,
        values,
        category: { id: expense.categoryId, name: categoryName ?? "Current category" },
        fundingTreatment: expense.fundingTreatment,
        submitKey: null,
      });
    },
    setValues(values: Partial<ExpenseFormValues>) {
      if (draft) patch({ values: { ...draft.values, ...values } });
    },
    setCategory(category: { id: string; name: string }) {
      patch({ category });
    },
    setFundingTreatment(fundingTreatment: FundingTreatment) {
      patch({ fundingTreatment });
    },
    /** Records what the server now holds after a create/update/funding call. */
    markSaved(expense: Expense) {
      if (!draft) return;
      patch({
        expenseId: expense.id,
        saved: {
          referenceNumber: expense.referenceNumber,
          description: expense.description,
          amount: expense.amount,
          expenseDate: expense.expenseDate,
          categoryId: expense.categoryId,
        },
        savedFunding: expense.fundingTreatment,
      });
    },
    addReceipt(receipt: LocalReceipt) {
      if (draft) patch({ receipts: [...(draft.receipts ?? []), receipt] });
    },
    removeReceipt(clientUploadId: string) {
      if (draft) {
        patch({ receipts: (draft.receipts ?? []).filter((r) => r.clientUploadId !== clientUploadId) });
      }
    },
    markReceiptUploaded(clientUploadId: string) {
      if (draft) {
        patch({
          receipts: (draft.receipts ?? []).map((r) =>
            r.clientUploadId === clientUploadId ? { ...r, uploaded: true } : r,
          ),
        });
      }
    },
    setSubmitKey(submitKey: string) {
      patch({ submitKey });
    },
    /** Loads a previously saved draft (app restart, or an outbox retry). */
    replace(next: ExpenseDraft | null) {
      set(next);
    },
    clear() {
      set(null);
    },
  };
}

export type ExpenseDraftStore = ReturnType<typeof createExpenseDraftStore>;

/** App-wide draft store (one expense journey at a time). */
export const expenseDraftStore = createExpenseDraftStore();

export function useExpenseDraft(): ExpenseDraft | null {
  return useSyncExternalStore(expenseDraftStore.subscribe, expenseDraftStore.get);
}

/** The request body fields of a draft, normalized for the API. */
export function draftFields(draft: ExpenseDraft) {
  return {
    referenceNumber: draft.values.referenceNumber.trim(),
    description: draft.values.description.trim(),
    categoryId: draft.category?.id ?? "",
    amount: normalizeAmountInput(draft.values.amount),
    expenseDate: draft.values.expenseDate.trim(),
  };
}
