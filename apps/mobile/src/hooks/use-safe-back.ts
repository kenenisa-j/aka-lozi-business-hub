import { useCallback } from "react";
import { useRouter, type Href } from "expo-router";

/**
 * Back navigation that never dead-ends: goes back when there is history,
 * otherwise replaces with `fallback` (e.g. after a deep link or app reload).
 */
export function useSafeBack(fallback: Href): () => void {
  const router = useRouter();
  return useCallback(() => {
    if (router.canGoBack()) router.back();
    else router.replace(fallback);
  }, [router, fallback]);
}
