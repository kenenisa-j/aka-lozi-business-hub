import { useMemo } from "react";
import { StyleSheet, Text, View } from "react-native";
import { useLocalSearchParams } from "expo-router";
import { ErrorState, LoadingState, Notice, ScreenContainer } from "@/components/ui";
import { useBusinessResource } from "@/features/dashboard/use-business-resource";
import { communicationPaths } from "@/features/communication/api";
import { initials } from "@/features/communication/communication";
import { Avatar } from "@/features/communication/components";
import {
  useCommunicationContext,
  useMembers,
  useReloadOnFocus,
} from "@/features/communication/hooks";
import {
  conversationTitle,
  parseConversationDetails,
  parseMessageThread,
} from "@/features/communication/model";
import { ExpenseScreenHeader } from "@/features/expenses/components";
import { useSafeBack } from "@/hooks/use-safe-back";
import { formatDateTime, humanizeEnum } from "@/lib/format";
import { colors, radius, spacing, typography } from "@/theme";

/**
 * Messages · details. With a `messageId`: that message's sender, time and
 * content. Always: who is in the conversation. Messages in this app carry text
 * only, so there are never attachments to list.
 */
export default function ConversationInfoScreen() {
  const goBack = useSafeBack("/communication/messages");
  const { conversationId, messageId } = useLocalSearchParams<{
    conversationId: string;
    messageId?: string;
  }>();
  const { businessId, userId } = useCommunicationContext();
  const [token] = useReloadOnFocus();
  const members = useMembers(businessId, token);

  const details = useBusinessResource(
    businessId && conversationId ? communicationPaths.conversation(businessId, conversationId) : null,
    parseConversationDetails,
    token,
  );
  const thread = useBusinessResource(
    businessId && conversationId && messageId
      ? communicationPaths.messages(businessId, conversationId)
      : null,
    parseMessageThread,
    token,
  );

  const message = useMemo(
    () =>
      thread.state.status === "ready" && messageId
        ? (thread.state.data.messages.find((m) => m.id === messageId) ?? null)
        : null,
    [thread.state, messageId],
  );

  const roleOf = (id: string) => members.members.find((m) => m.userId === id)?.role ?? "";

  return (
    <ScreenContainer contentStyle={styles.content}>
      <ExpenseScreenHeader onBack={goBack} />
      <Text style={styles.title} accessibilityRole="header">
        {messageId ? "Message details" : "Conversation details"}
      </Text>

      {messageId ? (
        thread.state.status === "loading" ? (
          <LoadingState message="Loading message..." />
        ) : message ? (
          <View style={styles.card}>
            <Text style={styles.label}>From</Text>
            <Text style={styles.value}>
              {message.senderUserId === userId ? "You" : members.nameOf(message.senderUserId)}
            </Text>
            <Text style={styles.label}>Sent</Text>
            <Text style={styles.value}>{formatDateTime(message.createdAt)}</Text>
            <Text style={styles.label}>Message</Text>
            <Text style={styles.value} selectable>
              {message.body}
            </Text>
            <Text style={styles.label}>Attachments</Text>
            <Text style={styles.muted}>None. Messages here are text only.</Text>
          </View>
        ) : (
          <Notice tone="info" message="This message isn't available on this phone right now." />
        )
      ) : null}

      {details.state.status === "loading" ? (
        <LoadingState message="Loading conversation..." />
      ) : details.state.status === "error" ? (
        <ErrorState message={details.state.message} />
      ) : details.state.status === "forbidden" ? (
        <Notice tone="warning" title="No access" message={details.state.message} />
      ) : (
        <View style={styles.card}>
          <Text style={styles.label}>Conversation</Text>
          <Text style={styles.value}>
            {conversationTitle(
              {
                kind: details.state.data.kind,
                title: details.state.data.title,
                participantUserIds: details.state.data.participants.map((p) => p.userId),
              },
              userId,
              members.nameOf,
            )}
          </Text>
          <Text style={styles.label}>Started</Text>
          <Text style={styles.value}>{formatDateTime(details.state.data.createdAt)}</Text>
          <Text style={styles.label}>
            People ({details.state.data.participants.length})
          </Text>
          {details.state.data.participants.map((p) => {
            const name = p.userId === userId ? "You" : members.nameOf(p.userId);
            return (
              <View key={p.userId} style={styles.person}>
                <Avatar label={initials(name)} size={36} />
                <View style={styles.flex}>
                  <Text style={styles.value}>{name}</Text>
                  {roleOf(p.userId) ? (
                    <Text style={styles.muted}>{humanizeEnum(roleOf(p.userId))}</Text>
                  ) : null}
                </View>
              </View>
            );
          })}
        </View>
      )}
    </ScreenContainer>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  content: { gap: spacing.lg },
  title: { ...typography.display, color: colors.textPrimary },
  card: {
    gap: spacing.xs,
    padding: spacing.lg,
    borderRadius: radius.lg,
    borderWidth: 1,
    borderColor: colors.border,
    backgroundColor: colors.surface,
  },
  label: { ...typography.caption, color: colors.textSecondary, marginTop: spacing.sm },
  value: { ...typography.body, color: colors.textPrimary },
  muted: { ...typography.caption, color: colors.textMuted },
  person: { flexDirection: "row", alignItems: "center", gap: spacing.md, paddingVertical: spacing.xs },
});
