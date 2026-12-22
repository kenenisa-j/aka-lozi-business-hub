import { useState } from "react";
import { Pressable, StyleSheet, Text, View } from "react-native";
import { useSafeBack } from "@/hooks/use-safe-back";
import { Ionicons } from "@expo/vector-icons";
import {
  AppHeader,
  Badge,
  Button,
  Card,
  ScreenContainer,
} from "@/components/ui";
import { useAuth, useSignedInAccount } from "@/features/auth/AuthProvider";
import { MyBalanceCard } from "@/features/finance/MyBalanceCard";
import { useApiHealth } from "@/hooks/use-api-health";
import { getApiConfig } from "@/lib/env";
import { formatDate, humanizeEnum } from "@/lib/format";
import { colors, radius, spacing, typography } from "@/theme";

export default function ProfileSettingsScreen() {
  const goBack = useSafeBack("/(tabs)/more");
  const account = useSignedInAccount();
  const { activeMembership, selectBusiness, signOut } = useAuth();
  const apiConfig = getApiConfig();
  const { state: healthState, refresh } = useApiHealth(false);
  const [signingOut, setSigningOut] = useState(false);

  const handleSignOut = async () => {
    setSigningOut(true);
    // Navigation returns to the welcome screen once the session is cleared.
    await signOut();
  };

  if (!account) {
    return null;
  }

  return (
    <ScreenContainer>
      <AppHeader
        eyebrow="Account & App"
        title="Profile & Settings"
        subtitle="Your account, business access, and API connection."
        onBack={goBack}
      />

      <Card>
        <View style={styles.identityRow}>
          <View style={styles.avatar}>
            <Ionicons name="person-outline" size={24} color={colors.brandPrimary} />
          </View>
          <View style={styles.textGroup}>
            <Text style={styles.name}>
              {account.profile?.fullName || "Name not set"}
            </Text>
            <Text style={styles.metaText}>{account.user.email ?? "No email on file"}</Text>
            {account.profile?.phone ? (
              <Text style={styles.metaText}>{account.profile.phone}</Text>
            ) : null}
          </View>
        </View>
      </Card>

      {activeMembership?.role === "partner" ? <MyBalanceCard /> : null}

      <Card>
        <Text style={styles.cardTitle}>Business Access</Text>
        {account.memberships.map((membership) => {
          const isActive = membership.businessId === activeMembership?.businessId;
          const canSwitch = !isActive && account.memberships.length > 1;
          return (
            <Pressable
              key={membership.businessId}
              onPress={canSwitch ? () => selectBusiness(membership.businessId) : undefined}
              disabled={!canSwitch}
              accessibilityRole={canSwitch ? "button" : undefined}
              accessibilityState={{ selected: isActive }}
              accessibilityLabel={
                canSwitch ? `Switch to ${membership.businessName}` : membership.businessName
              }
              style={({ pressed }) => [
                styles.membershipRow,
                isActive && styles.membershipActive,
                pressed && canSwitch && styles.pressed,
              ]}
            >
              <View style={styles.textGroup}>
                <Text style={styles.membershipName}>{membership.businessName}</Text>
                <Text style={styles.metaText}>
                  {humanizeEnum(membership.role)}
                  {membership.ownershipPercentage > 0
                    ? ` · ${membership.ownershipPercentage}% ownership`
                    : ""}
                  {membership.joinedAt ? ` · Joined ${formatDate(membership.joinedAt)}` : ""}
                </Text>
              </View>
              {isActive ? (
                <Badge label="Active" tone="success" />
              ) : membership.businessStatus === "archived" ? (
                <Badge label="Archived" tone="neutral" />
              ) : canSwitch ? (
                <Text style={styles.switchText}>Switch</Text>
              ) : null}
            </Pressable>
          );
        })}
      </Card>

      <Card>
        <View style={styles.rowBetween}>
          <Text style={styles.cardTitle}>API Environment</Text>
          <Badge
            label={apiConfig.environment}
            tone={apiConfig.environment === "production" ? "warning" : "brand"}
          />
        </View>
        <Text style={styles.metaText}>
          Base URL: {apiConfig.baseUrl ?? "Not configured"}
        </Text>
        {apiConfig.configError ? (
          <Text style={styles.errorText}>{apiConfig.configError}</Text>
        ) : null}
        {healthState.status === "reachable" ? (
          <Text style={styles.successText}>
            Health check passed ({healthState.service}).
          </Text>
        ) : null}
        {healthState.status === "unreachable" ? (
          <Text style={styles.errorText}>{healthState.message}</Text>
        ) : null}
        <Button
          label={
            healthState.status === "checking"
              ? "Testing Connection..."
              : "Test /api/health"
          }
          onPress={() => void refresh()}
          variant="outline"
          loading={healthState.status === "checking"}
        />
      </Card>

      <Button
        label={signingOut ? "Signing Out..." : "Sign Out"}
        onPress={() => void handleSignOut()}
        loading={signingOut}
        variant="primary"
      />
      <Text style={styles.footnote}>
        Signing out always removes your session from this device and also asks the
        server to revoke it.
      </Text>
    </ScreenContainer>
  );
}

const styles = StyleSheet.create({
  identityRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: spacing.md,
  },
  avatar: {
    width: 52,
    height: 52,
    borderRadius: 26,
    backgroundColor: colors.brandPrimarySoft,
    alignItems: "center",
    justifyContent: "center",
  },
  textGroup: {
    flex: 1,
    gap: 2,
  },
  name: {
    ...typography.h2,
    color: colors.textPrimary,
  },
  rowBetween: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: spacing.sm,
  },
  cardTitle: {
    ...typography.h3,
    color: colors.textPrimary,
  },
  membershipRow: {
    minHeight: 56,
    flexDirection: "row",
    alignItems: "center",
    gap: spacing.md,
    padding: spacing.md,
    borderRadius: radius.md,
    borderWidth: 1,
    borderColor: colors.border,
  },
  membershipActive: {
    borderColor: colors.brandPrimary,
    backgroundColor: colors.brandPrimarySoft,
  },
  membershipName: {
    ...typography.bodyMedium,
    color: colors.textPrimary,
  },
  switchText: {
    ...typography.label,
    color: colors.brandPrimary,
  },
  pressed: {
    opacity: 0.8,
  },
  metaText: {
    ...typography.caption,
    color: colors.textSecondary,
  },
  errorText: {
    ...typography.caption,
    color: colors.danger,
  },
  successText: {
    ...typography.caption,
    color: colors.success,
  },
  footnote: {
    ...typography.caption,
    color: colors.textMuted,
    textAlign: "center",
  },
});
