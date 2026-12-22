import { useSyncExternalStore } from "react";
import { newClientId } from "@/features/communication/api";
import { setCartQuantity, type CartLine, type PaymentMethod } from "@/features/sales/sale-model";

/**
 * The sale being made right now. It lives in memory only: a sale becomes
 * permanent when it is confirmed (and then it is saved in the outbox).
 *
 * `clientSaleId` is made once per sale and reused for every attempt, so pressing
 * Confirm twice, or retrying after a lost reply, can never record two sales.
 */
export interface CartState {
  lines: CartLine[];
  paymentMethod: PaymentMethod | null;
  clientSaleId: string | null;
}

const EMPTY: CartState = { lines: [], paymentMethod: null, clientSaleId: null };
let state: CartState = EMPTY;
const listeners = new Set<() => void>();

function set(next: CartState) {
  state = next;
  listeners.forEach((l) => l());
}

export const cartStore = {
  get: (): CartState => state,
  subscribe(listener: () => void) {
    listeners.add(listener);
    return () => {
      listeners.delete(listener);
    };
  },
  setQuantity(productId: string, quantity: number) {
    set({ ...state, lines: setCartQuantity(state.lines, productId, quantity), clientSaleId: null });
  },
  setPayment(method: PaymentMethod) {
    set({ ...state, paymentMethod: method });
  },
  /** The id for this sale; created the first time it is needed. */
  ensureSaleId(): string {
    if (!state.clientSaleId) set({ ...state, clientSaleId: newClientId() });
    return state.clientSaleId as string;
  },
  clear() {
    set(EMPTY);
  },
};

export function useCart(): CartState {
  return useSyncExternalStore(cartStore.subscribe, cartStore.get);
}
