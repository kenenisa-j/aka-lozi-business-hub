import { useState } from "react";
import { StyleSheet, View } from "react-native";
import { AppHeader, Button, ErrorState, Notice, ScreenContainer } from "@/components/ui";
import { useAuth } from "@/features/auth/AuthProvider";
import { spacing } from "@/theme";

/**
 * A stored session exists but could not be verified (offline, timeout, or
 * server error). Credentials are kept so the user can retry without signing in
 * again; no business data is shown until the session is verified.
 */
export default function SessionUnavailableScreen() {
  const { state, retryRestore, signOut } = useAuth();
  const [retrying, setRetrying] = useState(false);
  const [signingOut, setSigningOut] = useState(false);

  const message =
    state.status === "unavailable"
      ? state.message
      : "Your session could not be verified right now.";

  const handleRetry = async () => {
    setRetrying(true);
    try {
      await retryRestore();
    } finally {
      setRetrying(false);
    }
  };

  const handleSignOut = async () => {
    setSigningOut(true);
    await signOut();
  };

  return (
    <ScreenContainer>
      <AppHeader
        eyebrow="Connection"
        title="Can't Verify Session"
        subtitle="Your saved sign-in is still on this device."
      />

      <ErrorState
        title="Unable to reach AKA LOZI"
        message={message}
        retryLabel={retrying ? "Retrying..." : "Try Again"}
        onRetry={retrying || signingOut ? undefined : () => void handleRetry()}
      />

      <Notice
        tone="info"
        message="Your business data is shown again as soon as we can confirm your sign-in."
      />

      <View style={styles.actions}>
        <Button
          label={retrying ? "Retrying..." : "Retry Connection"}
          onPress={() => void handleRetry()}
          loading={retrying}
          disabled={signingOut}
          variant="primary"
        />
        <Button
          label={signingOut ? "Signing Out..." : "Sign Out"}
          onPress={() => void handleSignOut()}
          loading={signingOut}
          disabled={retrying}
          variant="outline"
        />
      </View>
    </ScreenContainer>
  );
}

const styles = StyleSheet.create({
  actions: {
    gap: spacing.md,
  },
});
