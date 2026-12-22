import { useCallback, useState, useSyncExternalStore } from "react";
import { useFocusEffect } from "expo-router";
import { useAuth } from "@/features/auth/AuthProvider";
import type { PurchaseRequestDraft, RequestLineDraft } from "@/features/procurement/api";
import type { ProcurementCategory } from "@/features/procurement/model";

// ------------------------------------------------------------ request draft

type Listener = () => void;
let draft: PurchaseRequestDraft | null = null;
const listeners = new Set<Listener>();
const emit = () => listeners.forEach((l) => l());

let lineCounter = 0;
export function newLine(category: ProcurementCategory = "peanuts"): RequestLineDraft {
  lineCounter += 1;
  return {
    key: `line-${Date.now().toString(36)}-${lineCounter}`,
    description: "",
    category,
    quantity: "",
    unit: "",
    unitPrice: "",
    ledgerAccountId: null,
  };
}

/** The purchase request being filled in (Page 28 ↔ Page 29). */
export const requestDraftStore = {
  get: () => draft,
  subscribe(listener: Listener) {
    listeners.add(listener);
    return () => {
      listeners.delete(listener);
    };
  },
  start() {
    draft = {
      title: "",
      reason: "",
      requiredDate: "",
      notes: "",
      supplierId: null,
      supplierName: null,
      lines: [newLine()],
    };
    emit();
  },
  patch(changes: Partial<PurchaseRequestDraft>) {
    if (!draft) return;
    draft = { ...draft, ...changes };
    emit();
  },
  setLine(key: string, changes: Partial<RequestLineDraft>) {
    if (!draft) return;
    draft = {
      ...draft,
      lines: draft.lines.map((l) => (l.key === key ? { ...l, ...changes } : l)),
    };
    emit();
  },
  addLine() {
    if (!draft) return;
    draft = { ...draft, lines: [...draft.lines, newLine()] };
    emit();
  },
  removeLine(key: string) {
    if (!draft) return;
    draft = { ...draft, lines: draft.lines.filter((l) => l.key !== key) };
    emit();
  },
  clear() {
    draft = null;
    emit();
  },
};

export function useRequestDraft(): PurchaseRequestDraft | null {
  return useSyncExternalStore(requestDraftStore.subscribe, requestDraftStore.get);
}

// ------------------------------------------------------------ screen context

export function useProcurementContext() {
  const { activeMembership, authorizedRequest, state } = useAuth();
  const role = activeMembership?.role ?? null;
  return {
    businessId: activeMembership?.businessId ?? null,
    userId: state.status === "signedIn" ? state.account.user.id : null,
    role,
    request: authorizedRequest,
    /** procurement.manage: partner, manager, accountant. */
    canManage: role === "partner" || role === "manager" || role === "accountant",
    /** Approvals and goods receipts are founder (partner) actions. */
    isFounder: role === "partner",
  };
}

/** Reload token bumped each time the screen comes into focus. */
export function useFocusReload(): [number, () => void] {
  const [token, setToken] = useState(0);
  const reload = useCallback(() => setToken((n) => n + 1), []);
  useFocusEffect(
    useCallback(() => {
      setToken((n) => n + 1);
    }, []),
  );
  return [token, reload];
}
