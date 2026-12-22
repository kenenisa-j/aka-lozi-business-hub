import { useMemo, useState } from "react";
import { Pressable, RefreshControl, StyleSheet, Text, TextInput, View } from "react-native";
import { useRouter } from "expo-router";
import { Ionicons } from "@expo/vector-icons";
import { EmptyState, ErrorState, LoadingState, Notice, ScreenContainer } from "@/components/ui";
import { useBusinessResource } from "@/features/dashboard/use-business-resource";
import { communicationPaths } from "@/features/communication/api";
import { formatRelativeTime, initials } from "@/features/communication/communication";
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
  filterBySearch,
  parseConversationList,
} from "@/features/communication/model";
import { ExpenseScreenHeader } from "@/features/expenses/components";
import { useSafeBack } from "@/hooks/use-safe-back";
import { colors, radius, spacing, typography } from "@/theme";

/** Messages · inbox: your conversations, newest first. */
export default function MessagesInboxScreen() {
  const router = useRouter();
  const goBack = useSafeBack("/(tabs)/more");
  const { businessId, userId } = useCommunicationContext();
  const [token, reload] = useReloadOnFocus();
  const [query, setQuery] = useState("");
  const members = useMembers(businessId, token);
  const waiting = useWaitingMessages(businessId, null);

  useFocusedPolling(reload, 15000);
  useOnOutboxSettled(reload);

  const list = useBusinessResource(
    businessId ? communicationPaths.conversations(businessId) : null,
    parseConversationList,
    token,
  );

  const rows = useMemo(() => {
    if (list.state.status !== "ready") return [];
    const named = list.state.data.map((c) => ({
      conversation: c,
      title: conversationTitle(c, userId, members.nameOf),
    }));
    return filterBySearch(named, query, (row) => `${row.title} ${row.conversation.lastMessage?.body ?? ""}`);
  }, [list.state, members, query, userId]);

  return (
    <ScreenContainer
      contentStyle={styles.content}
      refreshControl={
        <RefreshControl
          refreshing={list.isRefreshing}
          onRefresh={reload}
          colors={[colors.brandPrimary]}
          tintColor={colors.brandPrimary}
        />
      }
    >
      <ExpenseScreenHeader
        onBack={goBack}
        right={
          <Pressable
            onPress={() => router.push("/communication/notifications")}
            accessibilityRole="button"
            accessibilityLabel="Notifications"
            hitSlop={8}
          >
            <Ionicons name="notifications-outline" size={22} color={colors.textPrimary} />
          </Pressable>
        }
      />
      <View style={styles.titleRow}>
        <View style={styles.flex}>
          <Text style={styles.title} accessibilityRole="header">
            Messages
          </Text>
          <Text style={styles.subtitle}>Connect with your team</Text>
        </View>
        <Pressable
          onPress={() => router.push("/communication/new")}
          accessibilityRole="button"
          accessibilityLabel="New conversation"
          style={({ pressed }) => [styles.newButton, pressed && styles.pressed]}
        >
          <Ionicons name="create-outline" size={20} color={colors.textOnBrand} />
          <Text style={styles.newButtonText}>New</Text>
        </Pressable>
      </View>

      <View style={styles.search}>
        <Ionicons name="search-outline" size={18} color={colors.textMuted} />
        <TextInput
          value={query}
          onChangeText={setQuery}
          placeholder="Search conversations"
          placeholderTextColor={colors.textMuted}
          accessibilityLabel="Search conversations"
          style={styles.searchInput}
          autoCorrect={false}
        />
      </View>

      {waiting.length > 0 ? (
        <Notice
          tone="info"
          message={`${waiting.length} ${waiting.length === 1 ? "message is" : "messages are"} saved on this phone and will be sent when you're back online.`}
        />
      ) : null}

      {list.state.status === "loading" ? (
        <LoadingState message="Loading conversations..." />
      ) : list.state.status === "forbidden" ? (
        <Notice tone="warning" title="No access" message={list.state.message} />
      ) : list.state.status === "error" ? (
        <ErrorState message={list.state.message} onRetry={reload} />
      ) : list.state.data.length === 0 ? (
        <EmptyState
          icon="chatbubbles-outline"
          title="No conversations yet"
          description="Start a conversation with someone in your business."
          actionLabel="New conversation"
          onAction={() => router.push("/communication/new")}
        />
      ) : rows.length === 0 ? (
        <EmptyState
          icon="search-outline"
          title="No matches"
          description="Try a different name or word."
        />
      ) : (
        <View style={styles.list}>
          {rows.map(({ conversation, title }) => {
            const last = conversation.lastMessage;
            const unread = conversation.unreadCount;
            return (
              <Pressable
                key={conversation.id}
                onPress={() =>
                  router.push({
                    pathname: "/communication/chat/[conversationId]",
                    params: { conversationId: conversation.id },
                  })
                }
                accessibilityRole="button"
                accessibilityLabel={`${title}${unread ? `, ${unread} unread` : ""}`}
                style={({ pressed }) => [styles.row, pressed && styles.pressed]}
              >
                <Avatar label={initials(title)} />
                <View style={styles.flex}>
                  <Text style={[styles.rowTitle, unread > 0 && styles.bold]} numberOfLines={1}>
                    {title}
                  </Text>
                  <Text
                    style={[styles.rowPreview, unread > 0 && styles.previewUnread]}
                    numberOfLines={1}
                  >
                    {last
                      ? `${
                          last.senderUserId === userId
                            ? "You: "
                            : conversation.kind === "direct"
                              ? ""
                              : `${members.nameOf(last.senderUserId)}: `
                        }${last.body}`
                      : "No messages yet"}
                  </Text>
                </View>
                <View style={styles.right}>
                  <Text style={styles.time}>
                    {formatRelativeTime(conversation.lastMessageAt ?? conversation.createdAt)}
                  </Text>
                  {unread > 0 ? (
                    <View style={styles.unread} accessibilityElementsHidden>
                      <Text style={styles.unreadText}>{unread > 99 ? "99+" : unread}</Text>
                    </View>
                  ) : null}
                </View>
              </Pressable>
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
  titleRow: { flexDirection: "row", alignItems: "center", gap: spacing.md },
  title: { ...typography.display, color: colors.textPrimary },
  subtitle: { ...typography.body, color: colors.textSecondary },
  newButton: {
    minHeight: 44,
    flexDirection: "row",
    alignItems: "center",
    gap: spacing.xs,
    paddingHorizontal: spacing.lg,
    borderRadius: radius.pill,
    backgroundColor: colors.brandPrimary,
  },
  newButtonText: { ...typography.label, color: colors.textOnBrand },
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
  },
  row: {
    minHeight: 72,
    flexDirection: "row",
    alignItems: "center",
    gap: spacing.md,
    padding: spacing.md,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: colors.border,
  },
  pressed: { opacity: 0.7 },
  rowTitle: { ...typography.bodyMedium, color: colors.textPrimary },
  bold: { fontWeight: "700" },
  rowPreview: { ...typography.caption, color: colors.textSecondary },
  previewUnread: { color: colors.textPrimary, fontWeight: "600" },
  right: { alignItems: "flex-end", gap: spacing.xs },
  time: { ...typography.caption, color: colors.textMuted },
  unread: {
    minWidth: 22,
    height: 22,
    paddingHorizontal: 6,
    borderRadius: 11,
    backgroundColor: colors.brandPrimary,
    alignItems: "center",
    justifyContent: "center",
  },
  unreadText: { ...typography.caption, color: colors.textOnBrand, fontWeight: "700" },
});
