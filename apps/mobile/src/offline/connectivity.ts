import { useSyncExternalStore } from "react";

/**
 * Whether the app can currently reach AKA LOZI.
 *
 * Two signals are combined:
 * - the device's network state (NetInfo), and
 * - the result of the latest real request (a phone can have Wi-Fi but no route
 *   to the business server, or the reverse).
 *
 * `online` is false as soon as either signal says we are cut off, and becomes
 * true again when the device reconnects or any request succeeds.
 */
export interface ConnectivityState {
  deviceConnected: boolean | null;
  serverReachable: boolean | null;
  online: boolean;
  /** Epoch ms of the last successful request, if any this session. */
  lastContactAt: number | null;
}

type Listener = () => void;

function derive(
  deviceConnected: boolean | null,
  serverReachable: boolean | null,
  lastContactAt: number | null,
): ConnectivityState {
  return {
    deviceConnected,
    serverReachable,
    online: deviceConnected !== false && serverReachable !== false,
    lastContactAt,
  };
}

let state: ConnectivityState = derive(null, null, null);
const listeners = new Set<Listener>();
let started = false;

function setState(next: ConnectivityState) {
  if (
    next.deviceConnected === state.deviceConnected &&
    next.serverReachable === state.serverReachable &&
    next.lastContactAt === state.lastContactAt
  ) {
    return;
  }
  state = next;
  listeners.forEach((listener) => listener());
}

export const connectivity = {
  get: (): ConnectivityState => state,
  subscribe(listener: Listener): () => void {
    listeners.add(listener);
    return () => {
      listeners.delete(listener);
    };
  },
  /** A request got an HTTP response (any status). */
  reportReachable(now: number = Date.now()) {
    setState(derive(state.deviceConnected ?? true, true, now));
  },
  /** A request failed without any HTTP response (network error / timeout). */
  reportUnreachable() {
    setState(derive(state.deviceConnected, false, state.lastContactAt));
  },
  reportDevice(connected: boolean | null) {
    // When the device reconnects, give the server the benefit of the doubt so
    // pending work is retried right away.
    const serverReachable = connected ? null : state.serverReachable;
    setState(derive(connected, serverReachable, state.lastContactAt));
  },
  /** Starts listening to the device network state (idempotent). */
  start() {
    if (started) return;
    started = true;
    try {
      // eslint-disable-next-line @typescript-eslint/no-require-imports
      const NetInfo = require("@react-native-community/netinfo") as typeof import("@react-native-community/netinfo");
      NetInfo.default.addEventListener((info) => {
        const connected =
          info.isConnected === false || info.isInternetReachable === false
            ? false
            : info.isConnected === true
              ? true
              : null;
        connectivity.reportDevice(connected);
      });
    } catch {
      // NetInfo unavailable: rely on request results only.
    }
  },
  /** Test hook. */
  resetForTests() {
    state = derive(null, null, null);
    listeners.clear();
  },
};

export function useConnectivity(): ConnectivityState {
  return useSyncExternalStore(connectivity.subscribe, connectivity.get);
}
