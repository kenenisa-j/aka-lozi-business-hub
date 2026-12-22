import { useState } from "react";
import { StyleSheet, Text, View } from "react-native";
import {
  AppHeader,
  Badge,
  Button,
  Card,
  EmptyState,
  Input,
  Notice,
  ScreenContainer,
} from "@/components/ui";
import { useAuth, useSignedInAccount } from "@/features/auth/AuthProvider";
import { describeSalesError, salesPaths } from "@/features/sales/api";
import { colors, spacing, typography } from "@/theme";

/**
 * Shown when the signed-in user has no usable business membership.
 *
 * Backend reality (apps/api): there is no self-service "create/join business"
 * endpoint. The only onboarding endpoints (/api/businesses/onboarding and
 * /api/v1/onboarding/bootstrap) perform the one-time three-founder workspace
 * bootstrap, and no member-invitation endpoint exists. This screen therefore
 * reports the real state instead of simulating onboarding.
 */
export default function OnboardingScreen() {
  const account = useSignedInAccount();
  const { businessAccess, reloadAccount, signOut, authorizedRequest } = useAuth();
  const [code, setCode] = useState("");
  const [joining, setJoining] = useState(false);
  const [joinError, setJoinError] = useState<string | null>(null);
  const [checking, setChecking] = useState(false);
  const [checkError, setCheckError] = useState<string | null>(null);
  const [signingOut, setSigningOut] = useState(false);

  const handleCheckAgain = async () => {
    setChecking(true);
    setCheckError(null);
    try {
      // If a membership now exists, navigation moves to the dashboard.
      setCheckError(await reloadAccount());
    } finally {
      setChecking(false);
    }
  };

  const handleJoin = async () => {
    if (code.trim().length < 6) {
      setJoinError("Type the invitation code a founder gave you.");
      return;
    }
    setJoining(true);
    setJoinError(null);
    try {
      await authorizedRequest(salesPaths.acceptInvite, { method: "POST", body: { code: code.trim() } });
      // The new membership moves the app to the workspace.
      setJoinError(await reloadAccount());
    } catch (caught) {
      setJoinError(describeSalesError(caught));
    } finally {
      setJoining(false);
    }
  };

  const handleSignOut = async () => {
    setSigningOut(true);
    await signOut();
  };

  const archived = businessAccess === "archived";
  const displayName = account?.profile?.fullName || account?.user.email || "your account";

  return (
    <ScreenContainer>
      <AppHeader
        eyebrow="Business Access"
        title={archived ? "Business Archived" : "No Business Workspace"}
        subtitle={`Signed in as ${displayName}`}
        rightSlot={<Badge label="Onboarding" tone="accent" />}
      />

      {archived ? (
        <EmptyState
          icon="archive-outline"
          title="Your business workspace is archived"
          description="The business linked to your account is archived, so its operational data is not available in the app."
        />
      ) : (
        <EmptyState
          icon="business-outline"
          title="You are not a member of a business yet"
          description="Your account is active, but it has no business membership. Business access must be assigned to your account before the dashboard is available."
        />
      )}

      {!archived ? (
        <Card>
          <Text style={styles.cardTitle}>Have an invitation code?</Text>
          <Text style={styles.listItem}>
            If a founder gave you a code to join AKA LOZI as a sales operator, enter it here.
          </Text>
          <Input
            label="Invitation code"
            value={code}
            onChangeText={setCode}
            autoCapitalize="characters"
            autoCorrect={false}
            placeholder="AK-XXXXX-XXXXX"
            maxLength={24}
          />
          {joinError ? <Notice tone="error" message={joinError} /> : null}
          <Button
            label={joining ? "Joining..." : "Join with code"}
            onPress={() => void handleJoin()}
            loading={joining}
            disabled={checking || signingOut}
          />
        </Card>
      ) : null}

      <Card variant="muted">
        <Text style={styles.cardTitle}>No code?</Text>
        <Text style={styles.listItem}>
          Ask one of the founders to give you an invitation, or to add you to the business. Then tap
          Check Again.
        </Text>
      </Card>

      {checkError ? <Notice tone="error" message={checkError} /> : null}

      <View style={styles.actions}>
        <Button
          label={checking ? "Checking..." : "Check Again"}
          onPress={() => void handleCheckAgain()}
          loading={checking}
          disabled={signingOut}
          variant="primary"
        />
        <Button
          label={signingOut ? "Signing Out..." : "Sign Out"}
          onPress={() => void handleSignOut()}
          loading={signingOut}
          disabled={checking}
          variant="outline"
        />
      </View>
    </ScreenContainer>
  );
}

const styles = StyleSheet.create({
  cardTitle: {
    ...typography.h3,
    color: colors.textPrimary,
  },
  list: {
    gap: spacing.sm,
  },
  listItem: {
    ...typography.body,
    color: colors.textSecondary,
  },
  actions: {
    gap: spacing.md,
  },
});
