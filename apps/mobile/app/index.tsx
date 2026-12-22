import { useEffect, useState } from "react";
import { StyleSheet, Text, View } from "react-native";
import { useRouter, type Href } from "expo-router";
import * as SplashScreen from "expo-splash-screen";
import { StatusBar } from "expo-status-bar";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { BrandLockup } from "@/components/brand/BrandLockup";
import { BrandSpinner } from "@/components/brand/BrandSpinner";
import { WaveBackdrop } from "@/components/brand/WaveBackdrop";
import { useAuth } from "@/features/auth/AuthProvider";
import { colors, spacing, typography } from "@/theme";

/** After this long, tell the user we are still waiting on the network. */
const SLOW_RESTORE_MS = 6000;
/** Re-issue the hand-off navigation if the first attempt was dropped. */
const REDIRECT_RETRY_MS = 400;
const MAX_REDIRECT_ATTEMPTS = 10;

/**
 * Launch route (Page 01 — Splash).
 *
 * Shown while AuthProvider restores and verifies the stored session. Routing is
 * derived from the real session state: one deferred replace per target change,
 * so there are no loops and the screen is never blank while handing off. Network
 * failures cannot hang here: every restore request has a client timeout and
 * resolves to the "unavailable" state, which routes to the retry screen.
 */
export default function LaunchScreen() {
  const router = useRouter();
  const { state, businessAccess, businessSelectionRequired } = useAuth();

  useEffect(() => {
    // The native splash uses the same ivory background and logo, so this hand-over is seamless.
    void SplashScreen.hideAsync().catch(() => {});
  }, []);

  const target = launchTarget(state.status, businessAccess, businessSelectionRequired);

  // Navigate after the navigator has committed. When a guard turns false (for
  // example right after login) Expo Router swaps this screen in *during* that
  // same render, and a navigation fired then can be dropped. So we navigate on
  // the next tick and keep retrying while this screen is still mounted; a
  // successful replace unmounts it, which clears the timer. Not tied to focus,
  // because a screen swapped in by a guard may never receive a focus event.
  useEffect(() => {
    if (!target) return undefined;
    let attempts = 0;
    const go = () => {
      attempts += 1;
      router.replace(target);
    };
    const first = setTimeout(go, 0);
    const retry = setInterval(() => {
      if (attempts >= MAX_REDIRECT_ATTEMPTS) {
        clearInterval(retry);
        return;
      }
      go();
    }, REDIRECT_RETRY_MS);
    return () => {
      clearTimeout(first);
      clearInterval(retry);
    };
  }, [router, target]);

  return <SplashView />;
}

/** Where the verified session state sends the user; null while still restoring. */
function launchTarget(
  status: ReturnType<typeof useAuth>["state"]["status"],
  businessAccess: ReturnType<typeof useAuth>["businessAccess"],
  businessSelectionRequired: boolean,
): Href | null {
  switch (status) {
    case "signedOut":
      return "/(auth)/welcome";
    case "unavailable":
      return "/session-unavailable";
    case "signedIn":
      if (businessAccess !== "ready") return "/onboarding";
      return businessSelectionRequired ? "/select-business" : "/(tabs)";
    case "restoring":
      return null;
  }
}

function SplashView() {
  const insets = useSafeAreaInsets();
  const [slow, setSlow] = useState(false);

  useEffect(() => {
    const timer = setTimeout(() => setSlow(true), SLOW_RESTORE_MS);
    return () => clearTimeout(timer);
  }, []);

  const message = slow ? "Still connecting to AKA LOZI..." : "Loading your workspace...";

  return (
    <View style={styles.container}>
      <StatusBar style="dark" />
      <WaveBackdrop />

      <View style={[styles.brandArea, { paddingTop: insets.top }]}>
        <BrandLockup />
      </View>

      <View
        style={[styles.loader, { paddingBottom: insets.bottom + spacing.xxl }]}
        accessibilityRole="progressbar"
        accessibilityLabel={message}
        accessibilityLiveRegion="polite"
      >
        <BrandSpinner />
        <Text style={styles.message}>{message}</Text>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: colors.background,
    overflow: "hidden",
  },
  brandArea: {
    flex: 1,
    alignItems: "center",
    justifyContent: "center",
    paddingHorizontal: spacing.xl,
  },
  loader: {
    alignItems: "center",
    gap: spacing.md,
    paddingHorizontal: spacing.xl,
  },
  message: {
    ...typography.bodyMedium,
    color: colors.brandPrimary,
    textAlign: "center",
  },
});
