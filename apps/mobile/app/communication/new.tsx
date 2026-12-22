import { useMemo, useState } from "react";
import { Pressable, StyleSheet, Text, TextInput, View } from "react-native";
import { useRouter } from "expo-router";
import { Ionicons } from "@expo/vector-icons";
import { Button, EmptyState, LoadingState, Notice, ScreenContainer } from "@/components/ui";
import { describeCommunicationError, startConversation } from "@/features/communication/api";
import {
  contactableMembers,
  initials,
} from "@/features/communication/communication";
import { Avatar } from "@/features/communication/components";
import { useCommunicationContext, useMembers } from "@/features/communication/hooks";
import { filterBySearch } from "@/features/communication/model";
import { ExpenseScreenHeader } from "@/features/expenses/components";
import { useConnectivity } from "@/offline/connectivity";
import { useSafeBack } from "@/hooks/use-safe-back";
import { humanizeEnum } from "@/lib/format";
import { colors, radius, spacing, typography } from "@/theme";

/** Messages · new conversation: pick one person, or several for a group. */
export default function NewConversationScreen() {
  const router = useRouter();
  const goBack = useSafeBack("/communication/messages");
  const { businessId, userId, request } = useCommunicationContext();
  const members = useMembers(businessId);
  const { online } = useConnectivity();
  const [query, setQuery] = useState("");
  const [selected, setSelected] = useState<string[]>([]);
  const [groupName, setGroupName] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const people = useMemo(
    () =>
      filterBySearch(
        contactableMembers(members.members, userId),
        query,
        (m) => `${m.fullName} ${m.role}`,
      ),
    [members.members, query, userId],
  );
  const isGroup = selected.length > 1;

  const toggle = (id: string) => {
    setError(null);
    setSelected((current) =>
      current.includes(id) ? current.filter((v) => v !== id) : [...current, id],
    );
  };

  const start = async () => {
    if (!businessId) return;
    if (selected.length === 0) {
      setError("Choose at least one person to message.");
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const { conversationId } = await startConversation(
        request,
        businessId,
        selected,
        isGroup ? groupName.trim() || null : null,
      );
      router.replace({
        pathname: "/communication/chat/[conversationId]",
        params: { conversationId },
      });
    } catch (caught) {
      setError(describeCommunicationError(caught));
      setBusy(false);
    }
  };

  return (
    <ScreenContainer contentStyle={styles.content} keyboardAware>
      <ExpenseScreenHeader onBack={goBack} />
      <View>
        <Text style={styles.title} accessibilityRole="header">
          New conversation
        </Text>
        <Text style={styles.subtitle}>Choose one person, or several for a group.</Text>
      </View>

      {!online ? (
        <Notice
          tone="warning"
          message="You're offline. Connect to start a new conversation; existing ones still open."
        />
      ) : null}

      <View style={styles.search}>
        <Ionicons name="search-outline" size={18} color={colors.textMuted} />
        <TextInput
          value={query}
          onChangeText={setQuery}
          placeholder="Search people"
          placeholderTextColor={colors.textMuted}
          accessibilityLabel="Search people"
          style={styles.searchInput}
          autoCorrect={false}
        />
      </View>

      {members.status === "loading" ? (
        <LoadingState message="Loading people..." />
      ) : people.length === 0 ? (
        <EmptyState
          icon="people-outline"
          title={query ? "No matches" : "No one else here yet"}
          description={
            query ? "Try a different name." : "Add people to your business to message them."
          }
        />
      ) : (
        <View style={styles.list}>
          {people.map((person) => {
            const on = selected.includes(person.userId);
            return (
              <Pressable
                key={person.userId}
                onPress={() => toggle(person.userId)}
                accessibilityRole="checkbox"
                accessibilityState={{ checked: on }}
                accessibilityLabel={`${person.fullName}, ${humanizeEnum(person.role)}`}
                style={({ pressed }) => [styles.row, on && styles.rowOn, pressed && styles.pressed]}
              >
                <Avatar label={initials(person.fullName)} />
                <View style={styles.flex}>
                  <Text style={styles.name}>{person.fullName}</Text>
                  <Text style={styles.role}>{humanizeEnum(person.role)}</Text>
                </View>
                <Ionicons
                  name={on ? "checkmark-circle" : "ellipse-outline"}
                  size={24}
                  color={on ? colors.brandPrimary : colors.textMuted}
                />
              </Pressable>
            );
          })}
        </View>
      )}

      {isGroup ? (
        <View style={styles.groupBox}>
          <Text style={styles.groupLabel}>Group name (optional)</Text>
          <TextInput
            value={groupName}
            onChangeText={setGroupName}
            placeholder="For example: Purchasing team"
            placeholderTextColor={colors.textMuted}
            maxLength={120}
            accessibilityLabel="Group name"
            style={styles.groupInput}
          />
        </View>
      ) : null}

      {error ? <Notice tone="error" message={error} /> : null}

      <Button
        label={
          selected.length > 1
            ? `Start group chat (${selected.length} people)`
            : "Start conversation"
        }
        onPress={() => void start()}
        loading={busy}
        disabled={selected.length === 0 || !online}
      />
    </ScreenContainer>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  content: { gap: spacing.lg },
  title: { ...typography.display, color: colors.textPrimary },
  subtitle: { ...typography.body, color: colors.textSecondary },
  search: {
    minHeight: 48,
    flexDirection: "row",
    alignItems: "center",
    gap: spacing.sm,
    paddingHorizontal: spacing.md,
    borderRadius: radius.md,
    borderWidth: 1,
    borderColor: colors.border,
    backgroundColor: colors.surface,
  },
  searchInput: { flex: 1, ...typography.body, color: colors.textPrimary, paddingVertical: 0 },
  list: {
    borderRadius: radius.lg,
    borderWidth: 1,
    borderColor: colors.border,
    backgroundColor: colors.surface,
    overflow: "hidden",
  },
  row: {
    minHeight: 64,
    flexDirection: "row",
    alignItems: "center",
    gap: spacing.md,
    padding: spacing.md,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: colors.border,
  },
  rowOn: { backgroundColor: colors.brandPrimarySoft },
  pressed: { opacity: 0.7 },
  name: { ...typography.bodyMedium, color: colors.textPrimary },
  role: { ...typography.caption, color: colors.textSecondary },
  groupBox: { gap: spacing.xs },
  groupLabel: { ...typography.label, color: colors.textPrimary },
  groupInput: {
    minHeight: 48,
    borderRadius: radius.md,
    borderWidth: 1,
    borderColor: colors.border,
    backgroundColor: colors.surface,
    paddingHorizontal: spacing.md,
    ...typography.body,
    color: colors.textPrimary,
  },
});
