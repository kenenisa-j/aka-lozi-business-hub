import { useState } from "react";
import { Pressable, RefreshControl, StyleSheet, Text, View } from "react-native";
import { Ionicons } from "@expo/vector-icons";
import { BrandLogo } from "@/components/brand/BrandLogo";
import { Button, EmptyState, Notice, ScreenContainer } from "@/components/ui";
import { useAuth, useSignedInAccount } from "@/features/auth/AuthProvider";
import { selectableMemberships } from "@/features/auth/business-selection";
import { humanizeEnum } from "@/lib/format";
import type { BusinessMembershipSummary } from "@/types/api";
import { colors, radius, spacing, typography } from "@/theme";

/**
 * Section 1 · Page 6 — Business Workspace Selection.
 *
 * Shown after sign-in / session restore when the user can open more than one
 * workspace. The list is the real membership data from /api/auth/me (archived
 * businesses excluded). Confirming calls selectBusiness(); the root navigator
 * guard then routes to the dashboard, so there is no manual navigation here.
 */
export default function SelectBusinessScreen() {
  const account = useSignedInAccount();
  const { selectBusiness, reloadAccount, signOut } = useAuth();
  const workspaces = selectableMemberships(account?.memberships ?? []);
  const [pendingId, setPendingId] = useState<string | null>(null);
  const [refreshing, setRefreshing] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);

  // Ignore a pending choice that is no longer in the (refreshed) list.
  const chosen = workspaces.find((w) => w.businessId === pendingId) ?? null;

  const refresh = async () => {
    if (refreshing) return;
    setRefreshing(true);
    setLoadError(null);
    try {
      setLoadError(await reloadAccount());
    } finally {
      setRefreshing(false);
    }
  };

  return (
    <ScreenContainer
      contentStyle={styles.content}
      refreshControl={
        <RefreshControl
          refreshing={refreshing}
          onRefresh={() => void refresh()}
          colors={[colors.brandPrimary]}
          tintColor={colors.brandPrimary}
        />
      }
    >
      <BrandLogo width={130} />

      <View style={styles.heading}>
        <Text style={styles.title} accessibilityRole="header">
          Select Your Business
        </Text>
        <Text style={styles.subtitle}>Choose a business workspace to continue</Text>
      </View>

      {loadError ? (
        <Notice tone="error" title="Couldn't refresh workspaces" message={loadError} />
      ) : null}

      {workspaces.length === 0 ? (
        <EmptyState
          icon="business-outline"
          title="No workspaces available"
          description="Your account has no active business workspace right now."
          actionLabel={refreshing ? "Checking..." : "Check Again"}
          onAction={() => void refresh()}
        />
      ) : (
        <View style={styles.list} accessibilityRole="radiogroup">
          {workspaces.map((workspace) => (
            <WorkspaceCard
              key={workspace.businessId}
              workspace={workspace}
              selected={workspace.businessId === chosen?.businessId}
              onPress={() => setPendingId(workspace.businessId)}
            />
          ))}
        </View>
      )}

      <View style={styles.actions}>
        <Button
          label="Continue"
          onPress={() => {
            if (chosen) selectBusiness(chosen.businessId);
          }}
          disabled={!chosen}
          variant="primary"
          style={styles.primary}
        />
        <Button label="Sign Out" onPress={() => void signOut()} variant="ghost" />
      </View>
    </ScreenContainer>
  );
}

function WorkspaceCard({
  workspace,
  selected,
  onPress,
}: {
  workspace: BusinessMembershipSummary;
  selected: boolean;
  onPress: () => void;
}) {
  const details = [
    humanizeEnum(workspace.role),
    workspace.ownershipShares > 0 ? `${workspace.ownershipPercentage}% ownership` : null,
  ]
    .filter(Boolean)
    .join(" · ");

  return (
    <Pressable
      onPress={onPress}
      accessibilityRole="radio"
      accessibilityState={{ selected, checked: selected }}
      accessibilityLabel={`${workspace.businessName}, ${details}`}
      style={({ pressed }) => [
        styles.card,
        selected && styles.cardSelected,
        pressed && styles.cardPressed,
      ]}
    >
      <View style={[styles.iconWrap, selected && styles.iconWrapSelected]}>
        <Ionicons name="business" size={26} color={colors.brandPrimary} />
      </View>
      <View style={styles.cardText}>
        <Text style={styles.cardTitle} numberOfLines={2}>
          {workspace.businessName}
        </Text>
        <Text style={styles.cardMeta} numberOfLines={1}>
          {details}
        </Text>
      </View>
      <Ionicons name="chevron-forward" size={20} color={colors.textMuted} />
      {selected ? (
        <View style={styles.check}>
          <Ionicons name="checkmark" size={14} color={colors.textOnBrand} />
        </View>
      ) : null}
    </Pressable>
  );
}

const styles = StyleSheet.create({
  content: {
    flexGrow: 1,
    gap: spacing.xl,
    paddingTop: spacing.xl,
  },
  heading: {
    gap: spacing.xs,
    alignItems: "center",
  },
  title: {
    ...typography.display,
    color: colors.textPrimary,
    textAlign: "center",
  },
  subtitle: {
    ...typography.body,
    color: colors.textSecondary,
    textAlign: "center",
  },
  list: {
    gap: spacing.md,
  },
  card: {
    minHeight: 72,
    flexDirection: "row",
    alignItems: "center",
    gap: spacing.md,
    padding: spacing.lg,
    borderRadius: radius.lg,
    borderWidth: 1,
    borderColor: colors.border,
    backgroundColor: colors.surface,
  },
  cardSelected: {
    borderColor: colors.brandPrimary,
    borderWidth: 2,
    backgroundColor: colors.brandPrimarySoft,
  },
  cardPressed: {
    opacity: 0.85,
  },
  iconWrap: {
    width: 44,
    height: 44,
    borderRadius: radius.md,
    backgroundColor: colors.surfaceMuted,
    alignItems: "center",
    justifyContent: "center",
  },
  iconWrapSelected: {
    backgroundColor: colors.surface,
  },
  cardText: {
    flex: 1,
    gap: 2,
  },
  cardTitle: {
    ...typography.h3,
    color: colors.textPrimary,
  },
  cardMeta: {
    ...typography.caption,
    color: colors.textSecondary,
  },
  check: {
    position: "absolute",
    top: -8,
    right: -8,
    width: 24,
    height: 24,
    borderRadius: 12,
    backgroundColor: colors.brandPrimary,
    borderWidth: 2,
    borderColor: colors.background,
    alignItems: "center",
    justifyContent: "center",
  },
  actions: {
    gap: spacing.xs,
    marginTop: "auto",
  },
  primary: {
    minHeight: 52,
    borderRadius: radius.md,
  },
});
