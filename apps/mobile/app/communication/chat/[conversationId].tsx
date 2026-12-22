import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { FlatList, Pressable, StyleSheet, Text, TextInput, View } from "react-native";
import { useLocalSearchParams, useRouter } from "expo-router";
import { Ionicons } from "@expo/vector-icons";
import { ErrorState, LoadingState, Notice, ScreenContainer } from "@/components/ui";
import { useBusinessResource } from "@/features/dashboard/use-business-resource";
import {
  communicationPaths,
  describeCommunicationError,
  markRead,
  newClientId,
  sendChatMessage,
} from "@/features/communication/api";
import { initials } from "@/features/communication/communication";
import { Avatar } from "@/features/communication/components";
import {
  useCommunicationContext,
  useFocusedPolling,
  useMembers,
  useOnOutboxSettled,
  useReloadOnFocus,
  useWaitingMessages,
} from "@/features/communication/hooks";
import {
  conversationTitle,
  isSeenByEveryone,
  parseConversationList,
  parseMessageThread,
} from "@/features/communication/model";
import { ExpenseScreenHeader } from "@/features/expenses/components";
import { useSafeBack } from "@/hooks/use-safe-back";
import { colors, radius, spacing, typography } from "@/theme";

interface Bubble {
  key: string;
  messageId: string | null;
  mine: boolean;
  senderName: string;
  body: string;
  createdAt: string;
  state: "sent" | "seen" | "waiting" | "failed";
  note?: string;
}

function formatClock(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "";
  return date.toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
}

/** Messages · chat. */
export default function ChatScreen() {
  const router = useRouter();
  const goBack = useSafeBack("/communication/messages");
  const { conversationId } = useLocalSearchParams<{ conversationId: string }>();
  const { businessId, userId, request } = useCommunicationContext();
  const [token, reload] = useReloadOnFocus();
  const members = useMembers(businessId, token);
  const waiting = useWaitingMessages(businessId, conversationId ?? null);
  const [draft, setDraft] = useState("");
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const listRef = useRef<FlatList<Bubble>>(null);

  useFocusedPolling(reload, 6000);
  useOnOutboxSettled(reload);

  const thread = useBusinessResource(
    businessId && conversationId ? communicationPaths.messages(businessId, conversationId) : null,
    parseMessageThread,
    token,
  );
  // Conversation name comes from the inbox list (already saved on this phone).
  const inbox = useBusinessResource(
    businessId ? communicationPaths.conversations(businessId) : null,
    parseConversationList,
    0,
  );

  const conversation = useMemo(
    () =>
      inbox.state.status === "ready"
        ? (inbox.state.data.find((c) => c.id === conversationId) ?? null)
        : null,
    [inbox.state, conversationId],
  );
  const title = conversation ? conversationTitle(conversation, userId, members.nameOf) : "Chat";

  const bubbles = useMemo<Bubble[]>(() => {
    const sent: Bubble[] = [];
    const known = new Set<string>();
    if (thread.state.status === "ready") {
      const { messages, readReceipts } = thread.state.data;
      let lastMine: string | null = null;
      for (const m of messages) if (m.senderUserId === userId) lastMine = m.id;
      for (const m of messages) {
        known.add(m.clientMessageId);
        const mine = m.senderUserId === userId;
        sent.push({
          key: m.id,
          messageId: m.id,
          mine,
          senderName: mine ? "You" : members.nameOf(m.senderUserId),
          body: m.body,
          createdAt: m.createdAt,
          state: mine && m.id === lastMine && isSeenByEveryone(m, readReceipts) ? "seen" : "sent",
        });
      }
    }
    const pending: Bubble[] = waiting
      .filter((e) => e.operation.kind === "api.call")
      .flatMap((e) => {
        if (e.operation.kind !== "api.call") return [];
        const clientId = String(e.operation.body.clientMessageId ?? "");
        if (known.has(clientId)) return [];
        return [
          {
            key: `waiting-${e.id}`,
            messageId: null,
            mine: true,
            senderName: "You",
            body: String(e.operation.body.body ?? ""),
            createdAt: new Date(e.createdAt).toISOString(),
            state: e.status === "failed" || e.status === "conflict" ? "failed" : "waiting",
            note: e.message ?? undefined,
          } satisfies Bubble,
        ];
      });
    return [...sent, ...pending];
  }, [thread.state, waiting, members, userId]);

  // Tell AKA LOZI the newest message was seen (best effort, never queued).
  const newestId = thread.state.status === "ready" ? thread.state.data.messages.at(-1)?.id : null;
  useEffect(() => {
    if (businessId && conversationId && newestId) {
      markRead(request, communicationPaths.conversationRead(businessId, conversationId));
    }
  }, [businessId, conversationId, newestId, request]);

  const scrollToEnd = useCallback(() => {
    listRef.current?.scrollToEnd({ animated: true });
  }, []);

  const send = async () => {
    const body = draft.trim();
    if (!body || !businessId || !conversationId) return;
    setSending(true);
    setError(null);
    try {
      const outcome = await sendChatMessage(request, {
        businessId,
        conversationId,
        body,
        clientMessageId: newClientId(),
        recipient: title,
      });
      setDraft("");
      if (outcome.kind === "sent") reload();
    } catch (caught) {
      setError(describeCommunicationError(caught));
    } finally {
      setSending(false);
    }
  };

  return (
    <ScreenContainer scrollable={false} keyboardAware contentStyle={styles.screen}>
      <ExpenseScreenHeader
        onBack={goBack}
        right={
          <Pressable
            onPress={() =>
              router.push({
                pathname: "/communication/info/[conversationId]",
                params: { conversationId: conversationId ?? "" },
              })
            }
            accessibilityRole="button"
            accessibilityLabel="Conversation details"
            hitSlop={8}
          >
            <Ionicons name="information-circle-outline" size={24} color={colors.textPrimary} />
          </Pressable>
        }
      />
      <View style={styles.titleRow}>
        <Avatar label={initials(title)} size={40} />
        <View style={styles.flex}>
          <Text style={styles.title} numberOfLines={1} accessibilityRole="header">
            {title}
          </Text>
          {conversation?.kind === "group" ? (
            <Text style={styles.sub}>{conversation.participantUserIds.length} people</Text>
          ) : null}
        </View>
      </View>

      {thread.state.status === "loading" ? (
        <LoadingState message="Loading messages..." />
      ) : thread.state.status === "forbidden" ? (
        <Notice tone="warning" title="No access" message={thread.state.message} />
      ) : thread.state.status === "error" ? (
        <ErrorState message={thread.state.message} onRetry={reload} />
      ) : (
        <FlatList
          ref={listRef}
          data={bubbles}
          keyExtractor={(b) => b.key}
          style={styles.flex}
          contentContainerStyle={styles.messages}
          onContentSizeChange={scrollToEnd}
          showsVerticalScrollIndicator={false}
          ListEmptyComponent={
            <Text style={styles.empty}>No messages yet. Say hello below.</Text>
          }
          renderItem={({ item }) => (
            <Pressable
              disabled={!item.messageId}
              onPress={() =>
                router.push({
                  pathname: "/communication/info/[conversationId]",
                  params: { conversationId: conversationId ?? "", messageId: item.messageId ?? "" },
                })
              }
              accessibilityRole="button"
              accessibilityLabel={`${item.senderName}: ${item.body}`}
              style={[styles.bubbleWrap, item.mine ? styles.wrapMine : styles.wrapTheirs]}
            >
              {!item.mine && conversation?.kind === "group" ? (
                <Text style={styles.sender}>{item.senderName}</Text>
              ) : null}
              <View style={[styles.bubble, item.mine ? styles.mine : styles.theirs]}>
                <Text style={[styles.body, item.mine && styles.bodyMine]}>{item.body}</Text>
              </View>
              <View style={styles.meta}>
                <Text style={styles.time}>{formatClock(item.createdAt)}</Text>
                {item.state === "seen" ? <Text style={styles.status}>Seen</Text> : null}
                {item.state === "waiting" ? (
                  <Text style={styles.status}>Waiting to send</Text>
                ) : null}
                {item.state === "failed" ? (
                  <Text style={styles.failed}>{item.note ?? "Couldn't send"}</Text>
                ) : null}
              </View>
            </Pressable>
          )}
        />
      )}

      {error ? <Notice tone="error" message={error} /> : null}

      <View style={styles.composer}>
        <TextInput
          value={draft}
          onChangeText={setDraft}
          placeholder="Type a message"
          placeholderTextColor={colors.textMuted}
          accessibilityLabel="Message"
          multiline
          maxLength={4000}
          style={styles.input}
        />
        <Pressable
          onPress={() => void send()}
          disabled={sending || draft.trim().length === 0}
          accessibilityRole="button"
          accessibilityLabel="Send message"
          style={({ pressed }) => [
            styles.send,
            (sending || draft.trim().length === 0) && styles.sendDisabled,
            pressed && styles.pressed,
          ]}
        >
          <Ionicons name="send" size={20} color={colors.textOnBrand} />
        </Pressable>
      </View>
    </ScreenContainer>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  screen: { gap: spacing.md },
  titleRow: { flexDirection: "row", alignItems: "center", gap: spacing.md },
  title: { ...typography.h2, color: colors.textPrimary },
  sub: { ...typography.caption, color: colors.textSecondary },
  messages: { gap: spacing.md, paddingVertical: spacing.sm, flexGrow: 1 },
  empty: { ...typography.body, color: colors.textSecondary, textAlign: "center", marginTop: spacing.xl },
  bubbleWrap: { maxWidth: "82%", gap: 2 },
  wrapMine: { alignSelf: "flex-end", alignItems: "flex-end" },
  wrapTheirs: { alignSelf: "flex-start", alignItems: "flex-start" },
  sender: { ...typography.caption, color: colors.textSecondary },
  bubble: { paddingHorizontal: spacing.md, paddingVertical: spacing.sm, borderRadius: radius.lg },
  mine: { backgroundColor: colors.brandPrimary, borderBottomRightRadius: 4 },
  theirs: {
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.border,
    borderBottomLeftRadius: 4,
  },
  body: { ...typography.body, color: colors.textPrimary },
  bodyMine: { color: colors.textOnBrand },
  meta: { flexDirection: "row", gap: spacing.sm },
  time: { ...typography.caption, color: colors.textMuted },
  status: { ...typography.caption, color: colors.textSecondary },
  failed: { ...typography.caption, color: colors.danger },
  composer: { flexDirection: "row", alignItems: "flex-end", gap: spacing.sm },
  input: {
    flex: 1,
    minHeight: 48,
    maxHeight: 120,
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.sm,
    borderRadius: radius.lg,
    borderWidth: 1,
    borderColor: colors.border,
    backgroundColor: colors.surface,
    ...typography.body,
    color: colors.textPrimary,
  },
  send: {
    width: 48,
    height: 48,
    borderRadius: 24,
    backgroundColor: colors.brandPrimary,
    alignItems: "center",
    justifyContent: "center",
  },
  sendDisabled: { opacity: 0.45 },
  pressed: { opacity: 0.7 },
});
