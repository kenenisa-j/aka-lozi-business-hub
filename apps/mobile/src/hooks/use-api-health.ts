import { useCallback, useEffect, useRef, useState } from "react";
import { getApiConfig } from "@/lib/env";
import { ApiClientError } from "@/services/api-client";
import { checkApiHealth } from "@/services/health";

export type HealthState =
  | { status: "idle" }
  | { status: "unconfigured"; message: string }
  | { status: "checking" }
  | { status: "reachable"; service: string }
  | { status: "unreachable"; message: string };

/** Runs the health request and maps the outcome to a settled HealthState. */
async function fetchHealthState(): Promise<HealthState> {
  try {
    const result = await checkApiHealth();
    return { status: "reachable", service: result.service };
  } catch (error) {
    const message =
      error instanceof ApiClientError
        ? error.message
        : "Unable to reach backend API.";
    return { status: "unreachable", message };
  }
}

export function useApiHealth(autoCheck = false) {
  const [state, setState] = useState<HealthState>(() => {
    const cfg = getApiConfig();
    if (!cfg.isConfigured) {
      return {
        status: "unconfigured",
        message: cfg.configError ?? "API base URL not configured.",
      };
    }
    // With autoCheck the effect below starts the request immediately, so the
    // first render already shows "checking".
    return autoCheck ? { status: "checking" } : { status: "idle" };
  });

  // Prevents state updates after the screen using this hook has unmounted.
  const mountedRef = useRef(true);
  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  const refresh = useCallback(async () => {
    const cfg = getApiConfig();
    if (!cfg.isConfigured) {
      setState({
        status: "unconfigured",
        message: cfg.configError ?? "API base URL not configured.",
      });
      return;
    }

    setState({ status: "checking" });
    const next = await fetchHealthState();
    if (mountedRef.current) {
      setState(next);
    }
  }, []);

  // Initial automatic check: state only changes once the request settles
  // (initial state is already "checking"), so no synchronous setState here.
  useEffect(() => {
    if (!autoCheck || !getApiConfig().isConfigured) {
      return;
    }

    let active = true;
    void fetchHealthState().then((next) => {
      if (active) {
        setState(next);
      }
    });

    return () => {
      active = false;
    };
  }, [autoCheck]);

  return { state, refresh };
}
