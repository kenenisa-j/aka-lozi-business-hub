import { useMemo, useState } from "react";
import { Pressable, RefreshControl, StyleSheet, Text, TextInput, View } from "react-native";
import { useRouter } from "expo-router";
import { Ionicons } from "@expo/vector-icons";
import {
  Badge,
  EmptyState,
  ErrorState,
  LoadingState,
  Notice,
  ScreenContainer,
  type BadgeTone,
} from "@/components/ui";
import { useBusinessResource } from "@/features/dashboard/use-business-resource";
import { communicationPaths } from "@/features/communication/api";
import { formatRelativeTime } from "@/features/communication/communication";
import {
  useCommunicationContext,
  useMembers,
  useOnOutboxSettled,
  useReloadOnFocus,
  useWaitingAnnouncements,
} from "@/features/communication/hooks";
import {
  PRIORITY_LABELS,
  filterBySearch,
  parseAnnouncementList,
  type AnnouncementPriority,
} from "@/features/communication/model";
import { ExpenseScreenHeader } from "@/features/expenses/components";
import { useSafeBack } from "@/hooks/use-safe-back";
import { colors, radius, spacing, typography } from "@/theme";

const PRIORITY_TONE: Record<AnnouncementPriority, BadgeTone> = {
  normal: "neutral",
  important: "warning",
  urgent: "danger",
};

/** Announcements · list. */
export default function AnnouncementsListScreen() {
  const router = useRouter();
  const goBack = useSafeBack("/(tabs)/more");
  const { businessId, canPublish } = useCommunicationContext();
  const [token, reload] = useReloadOnFocus();
  const [query, setQuery] = useState("");
  const members = useMembers(businessId, token);
  const waiting = useWaitingAnnouncements(businessId);
  useOnOutboxSettled(reload);

  const list = useBusinessResource(
    businessId ? communicationPaths.announcements(businessId) : null,
    parseAnnouncementList,
    token,
  );

  const shown = useMemo(
    () =>
      list.state.status === "ready"
        ? filterBySearch(list.state.data, query, (a) => `${a.title} ${a.body}`)
        : [],
    [list.state, query],
  );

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
      <ExpenseScreenHeader onBack={goBack} />
      <View style={styles.titleRow}>
        <View style={styles.flex}>
          <Text style={styles.title} accessibilityRole="header">
            Announcements
          </Text>
          <Text style={styles.subtitle}>Company updates</Text>
        </View>
        {canPublish ? (
          <Pressable
            onPress={() => router.push("/communication/announcements/new")}
            accessibilityRole="button"
            accessibilityLabel="New announcement"
            style={({ pressed }) => [styles.newButton, pressed && styles.pressed]}
          >
            <Ionicons name="add" size={20} color={colors.textOnBrand} />
            <Text style={styles.newText}>New</Text>
          </Pressable>
        ) : null}
      </View>

      <View style={styles.search}>
        <Ionicons name="search-outline" size={18} color={colors.textMuted} />
        <TextInput
          value={query}
          onChangeText={setQuery}
          placeholder="Search announcements"
          placeholderTextColor={colors.textMuted}
          accessibilityLabel="Search announcements"
          style={styles.searchInput}
          autoCorrect={false}
        />
      </View>

      {waiting.length > 0 ? (
        <Notice
          tone="info"
          message={`${waiting.length} announcement ${waiting.length === 1 ? "change is" : "changes are"} saved on this phone and will go out when you're back online.`}
        />
      ) : null}

      {list.state.status === "loading" ? (
        <LoadingState message="Loading announcements..." />
      ) : list.state.status === "forbidden" ? (
        <Notice tone="warning" title="No access" message={list.state.message} />
      ) : list.state.status === "error" ? (
        <ErrorState message={list.state.message} onRetry={reload} />
      ) : list.state.data.length === 0 ? (
        <EmptyState
          icon="megaphone-outline"
          title="No announcements yet"
          description={
            canPublish
              ? "Share an update with everyone in your business."
              : "Company updates will appear here."
          }
          actionLabel={canPublish ? "New announcement" : undefined}
          onAction={canPublish ? () => router.push("/communication/announcements/new") : undefined}
        />
      ) : shown.length === 0 ? (
        <EmptyState icon="search-outline" title="No matches" description="Try a different word." />
      ) : (
        <View style={styles.cards}>
          {shown.map((a) => (
            <Pressable
              key={a.id}
              onPress={() =>
                router.push({
                  pathname: "/communication/announcements/[announcementId]",
                  params: { announcementId: a.id },
                })
              }
              accessibilityRole="button"
              accessibilityLabel={`${a.readByMe ? "" : "New. "}${a.title}. ${PRIORITY_LABELS[a.priority]}`}
              style={({ pressed }) => [styles.card, pressed && styles.pressed]}
            >
              <View style={styles.cardTop}>
                <View style={styles.badges}>
                  {!a.readByMe ? <Badge label="New" tone="brand" /> : null}
                  {a.priority !== "normal" ? (
                    <Badge label={PRIORITY_LABELS[a.priority]} tone={PRIORITY_TONE[a.priority]} />
                  ) : null}
                </View>
                <Text style={styles.time}>{formatRelativeTime(a.createdAt)}</Text>
              </View>
              <Text style={[styles.cardTitle, !a.readByMe && styles.bold]} numberOfLines={2}>
                {a.title}
              </Text>
              <Text style={styles.preview} numberOfLines={2}>
                {a.body}
              </Text>
              <Text style={styles.author}>By {members.nameOf(a.authorUserId)}</Text>
            </Pressable>
          ))}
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
  newText: { ...typography.label, color: colors.textOnBrand },
  pressed: { opacity: 0.7 },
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
  cards: { gap: spacing.md },
  card: {
    gap: spacing.xs,
    padding: spacing.lg,
    borderRadius: radius.lg,
    borderWidth: 1,
    borderColor: colors.border,
    backgroundColor: colors.surface,
  },
  cardTop: { flexDirection: "row", alignItems: "center", justifyContent: "space-between" },
  badges: { flexDirection: "row", gap: spacing.xs },
  time: { ...typography.caption, color: colors.textMuted },
  cardTitle: { ...typography.h3, color: colors.textPrimary },
  bold: { fontWeight: "700" },
  preview: { ...typography.body, color: colors.textSecondary },
  author: { ...typography.caption, color: colors.textMuted },
});
