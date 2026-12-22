import { useState } from "react";
import { Share, StyleSheet, Text, View } from "react-native";
import {
  Badge,
  BrandHeader,
  Button,
  Card,
  EmptyState,
  ErrorState,
  Input,
  LoadingState,
  Notice,
  ScreenContainer,
} from "@/components/ui";
import { useAuth } from "@/features/auth/AuthProvider";
import { useSafeBack } from "@/hooks/use-safe-back";
import {
  describeSalesError,
  salesPaths,
  useOperatorInvites,
  useSalesOperators,
} from "@/features/sales/api";
import { INVITE_STATUS_LABELS } from "@/features/sales/model";
import { formatDate } from "@/lib/format";
import { colors, spacing, typography } from "@/theme";

/** Founders invite the sales operator and can pause their access. */
export default function SalesTeamScreen() {
  const goBack = useSafeBack("/(tabs)/more");
  const { activeMembership, authorizedRequest } = useAuth();
  const businessId = activeMembership?.businessId ?? null;
  const isPartner = activeMembership?.role === "partner";
  const [reloadToken, setReloadToken] = useState(0);
  const reload = () => setReloadToken((n) => n + 1);
  const operators = useSalesOperators(reloadToken);
  const invites = useOperatorInvites(reloadToken);

  const [label, setLabel] = useState("");
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [fresh, setFresh] = useState<{ code: string; expiresAt: string } | null>(null);

  const run = async (key: string, action: () => Promise<void>) => {
    setBusy(key);
    setError(null);
    try {
      await action();
      reload();
    } catch (caught) {
      setError(describeSalesError(caught));
    } finally {
      setBusy(null);
    }
  };

  const createInvite = () =>
    run("create", async () => {
      if (!businessId) return;
      const result = await authorizedRequest<{ code: string; expiresAt: string }>(
        salesPaths.invites(businessId),
        { method: "POST", body: { label: label.trim() || null } },
      );
      setFresh({ code: result.code, expiresAt: result.expiresAt });
      setLabel("");
    });

  if (!isPartner) {
    return (
      <ScreenContainer contentStyle={styles.content}>
        <BrandHeader onBack={goBack} />
        <EmptyState
          icon="lock-closed-outline"
          title="Founders only"
          description="Only the founders can invite or manage the sales operator."
        />
      </ScreenContainer>
    );
  }

  return (
    <ScreenContainer contentStyle={styles.content} keyboardAware>
      <BrandHeader onBack={goBack} />
      <Text style={styles.title} accessibilityRole="header">
        Sales team
      </Text>
      <Text style={styles.subtitle}>
        The sales operator records daily sales. They can&apos;t see founder balances, investments,
        profit or business settings.
      </Text>

      <Card>
        <Text style={styles.cardTitle}>Invite a sales operator</Text>
        <Text style={styles.hint}>
          They create their own AKA LOZI account, then enter the code you give them. A code works
          once and expires after 7 days.
        </Text>
        <Input
          label="Who is it for? (optional)"
          value={label}
          onChangeText={setLabel}
          maxLength={80}
          placeholder="e.g. Market stall"
        />
        <Button
          label="Make an invitation code"
          onPress={() => void createInvite()}
          loading={busy === "create"}
          disabled={busy !== null}
        />
      </Card>

      {fresh ? (
        <Card variant="muted">
          <Text style={styles.cardTitle}>Your code</Text>
          <Text style={styles.code} selectable accessibilityLabel={`Invitation code ${fresh.code}`}>
            {fresh.code}
          </Text>
          <Text style={styles.hint}>
            Shown only now. Valid until {formatDate(fresh.expiresAt)}. Give it to the operator
            directly.
          </Text>
          <Button
            label="Share the code"
            variant="outline"
            onPress={() =>
              void Share.share({
                message: `Your AKA LOZI sales invitation code: ${fresh.code}\nOpen the app, sign in, and enter this code.`,
              })
            }
          />
        </Card>
      ) : null}

      {error ? <Notice tone="error" message={error} /> : null}

      <Text style={styles.section}>Sales operators</Text>
      {operators.state.status === "loading" ? (
        <LoadingState compact message="Loading..." />
      ) : operators.state.status !== "ready" ? (
        <ErrorState message="Couldn't load the team." onRetry={reload} />
      ) : operators.state.data.length === 0 ? (
        <Text style={styles.hint}>Nobody has joined as a sales operator yet.</Text>
      ) : (
        operators.state.data.map((operator) => (
          <Card key={operator.userId}>
            <View style={styles.row}>
              <View style={styles.flex}>
                <Text style={styles.cardTitle}>{operator.fullName}</Text>
                <Text style={styles.hint}>
                  {operator.status === "active" ? "Can sign in and record sales" : "Access paused"}
                </Text>
              </View>
              <Badge
                label={operator.status === "active" ? "Active" : "Paused"}
                tone={operator.status === "active" ? "success" : "neutral"}
              />
            </View>
            <Button
              label={operator.status === "active" ? "Pause access" : "Restore access"}
              variant={operator.status === "active" ? "outline" : "primary"}
              loading={busy === operator.userId}
              disabled={busy !== null}
              onPress={() =>
                void run(operator.userId, async () => {
                  if (!businessId) return;
                  await authorizedRequest(salesPaths.operator(businessId, operator.userId), {
                    method: "PATCH",
                    body: { status: operator.status === "active" ? "suspended" : "active" },
                  });
                })
              }
            />
          </Card>
        ))
      )}

      <Text style={styles.section}>Invitations</Text>
      {invites.state.status === "ready" && invites.state.data.length > 0 ? (
        invites.state.data.map((invite) => (
          <Card key={invite.id}>
            <View style={styles.row}>
              <View style={styles.flex}>
                <Text style={styles.cardTitle}>{invite.label || "Invitation"}</Text>
                <Text style={styles.hint}>
                  Code ends in {invite.codeHint} · until {formatDate(invite.expiresAt)}
                </Text>
              </View>
              <Badge label={INVITE_STATUS_LABELS[invite.status]} tone={invite.status === "active" ? "warning" : "neutral"} />
            </View>
            {invite.status === "active" ? (
              <Button
                label="Cancel this code"
                variant="ghost"
                loading={busy === invite.id}
                disabled={busy !== null}
                onPress={() =>
                  void run(invite.id, async () => {
                    if (!businessId) return;
                    await authorizedRequest(salesPaths.invite(businessId, invite.id), { method: "DELETE" });
                  })
                }
              />
            ) : null}
          </Card>
        ))
      ) : (
        <Text style={styles.hint}>No invitations yet.</Text>
      )}
    </ScreenContainer>
  );
}

const styles = StyleSheet.create({
  content: { gap: spacing.lg },
  title: { ...typography.h1, color: colors.textPrimary },
  subtitle: { ...typography.body, color: colors.textSecondary },
  section: { ...typography.h3, color: colors.textPrimary },
  cardTitle: { ...typography.h3, color: colors.textPrimary },
  hint: { ...typography.caption, color: colors.textMuted },
  code: { ...typography.h1, color: colors.brandPrimary, letterSpacing: 1 },
  row: { flexDirection: "row", alignItems: "center", gap: spacing.md },
  flex: { flex: 1 },
});
