import { Stack } from "expo-router";
import * as SplashScreen from "expo-splash-screen";
import { StatusBar } from "expo-status-bar";
import { SafeAreaProvider } from "react-native-safe-area-context";
import { AuthProvider, useAuth } from "@/features/auth/AuthProvider";
import { SyncEngine } from "@/offline/SyncEngine";
import { colors } from "@/theme";

// Keep the native splash until the launch route (app/index.tsx) has rendered
// the matching brand screen.
void SplashScreen.preventAutoHideAsync().catch(() => {
  // Already hidden or unsupported in this environment.
});

export default function RootLayout() {
  return (
    <SafeAreaProvider>
      <AuthProvider>
        {/* Android is edge-to-edge: the status bar is transparent and each
            screen's SafeAreaView paints colors.background behind it. */}
        <StatusBar style="dark" />
        <SyncEngine />
        <RootNavigator />
      </AuthProvider>
    </SafeAreaProvider>
  );
}

/**
 * Navigation is derived from the verified session state. Each group is only
 * registered while its guard is true, so protected screens cannot render (or be
 * deep-linked to) before the stored session has been checked with the server.
 * A guard turning false redirects to `index`, which routes to the right place.
 */
function RootNavigator() {
  const { state, businessAccess, businessSelectionRequired } = useAuth();
  const signedIn = state.status === "signedIn";
  const hasBusiness = signedIn && businessAccess === "ready";
  // Several workspaces and none chosen yet: only the picker is reachable.
  const choosingBusiness = hasBusiness && businessSelectionRequired;
  const inWorkspace = hasBusiness && !businessSelectionRequired;
  const isOperator = useAuth().activeMembership?.role === "sales_operator";
  const inFounderWorkspace = inWorkspace && !isOperator;
  const inOperatorWorkspace = inWorkspace && isOperator;

  return (
    <Stack
      screenOptions={{
        headerShown: false,
        contentStyle: { backgroundColor: colors.background },
        animation: "slide_from_right",
      }}
    >
      <Stack.Screen name="index" options={{ animation: "fade" }} />

      <Stack.Protected guard={state.status === "signedOut"} redirectTo="index">
        <Stack.Screen name="(auth)" options={{ animation: "fade" }} />
      </Stack.Protected>

      <Stack.Protected guard={state.status === "unavailable"} redirectTo="index">
        <Stack.Screen name="session-unavailable" options={{ animation: "fade" }} />
      </Stack.Protected>

      {/* Sync & offline status: any signed-in user (also before a workspace). */}
      <Stack.Protected guard={signedIn} redirectTo="index">
        <Stack.Screen name="sync" />
      </Stack.Protected>

      <Stack.Protected guard={signedIn && !hasBusiness} redirectTo="index">
        <Stack.Screen name="onboarding" options={{ animation: "fade" }} />
      </Stack.Protected>

      <Stack.Protected guard={choosingBusiness} redirectTo="index">
        <Stack.Screen name="select-business" options={{ animation: "fade" }} />
      </Stack.Protected>

      <Stack.Protected guard={inWorkspace} redirectTo="index">
        <Stack.Screen name="(tabs)" options={{ animation: "fade" }} />
        <Stack.Screen name="profile" />
        <Stack.Screen name="communication" />
        {/* Both roles: operators ask, founders decide. The server decides what each may do. */}
        <Stack.Screen name="stock-requests" />
        <Stack.Screen name="closing" />
        <Stack.Screen name="handover" />
        <Stack.Screen name="reports" />
      </Stack.Protected>

      {/* Sales screens: only the sales operator records sales. */}
      <Stack.Protected guard={inOperatorWorkspace} redirectTo="index">
        <Stack.Screen name="sell" />
      </Stack.Protected>

      {/* Founder areas. A sales operator cannot open them (the server refuses too). */}
      <Stack.Protected guard={inFounderWorkspace} redirectTo="index">
        <Stack.Screen name="approvals" />
        <Stack.Screen name="finance" />
        <Stack.Screen name="procurement" />
        <Stack.Screen name="inventory" />
        <Stack.Screen name="production" />
        <Stack.Screen name="expenses" />
        <Stack.Screen name="sales-setup" />
      </Stack.Protected>
    </Stack>
  );
}
