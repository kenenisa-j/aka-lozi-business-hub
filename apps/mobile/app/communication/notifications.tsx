import { useMemo, useState } from "react";
import { Pressable, RefreshControl, StyleSheet, Text, View } from "react-native";
import { useRouter } from "expo-router";
import { Ionicons } from "@expo/vector-icons";
import { EmptyState, ErrorState, LoadingState, Notice, ScreenContainer } from "@/components/ui";
import { parseApprovalInbox } from "@/features/dashboard/parsers";
import { useBusinessResource } from "@/features/dashboard/use-business-resource";
import { communicationPaths, markRead } from "@/features/communication/api";
import {
  actionItemsFromInbox,
  formatRelativeTime,
} from "@/features/communication/communication";
import {
  useCommunicationContext,
  useFocusedPolling,
  useReloadOnFocus,
} from "@/features/communication/hooks";
import { parseNotificationList } from "@/features/communication/model";
import { ExpenseScreenHeader } from "@/features/expenses/components";
import { useSafeBack } from "@/hooks/use-safe-back";
import { formatMoney } from "@/lib/format";
import { colors, radius, spacing, typography } from "@/theme";

type Filter = "all" | "unread" | "approvals";
const FILTERS: readonly { id: Filter; label: string }[] = [
  { id: "all", label: "All" },
  { id: "unread", label: "Unread" },
  { id: "approvals", label: "Approvals" },
];

/**
 * Notifications: updates sent to you (read / unread) plus, for founding
 * partners, expenses waiting for your approval.
 */
export default function NotificationsScreen() {
  const router = useRouter();
  const goBack = useSafeBack("/(tabs)/more");
  const { businessId, role, request } = useCommunicationContext();
  const isPartner = role === "partner";
  const [filter, setFilter] = useState<Filter>("all");
  const [token, reload] = useReloadOnFocus();
  useFocusedPolling(reload, 20000);

  const feed = useBusinessResource(
    businessId ? communicationPaths.notifications(businessId) : null,
    parseNotificationList,
    token,
  );
  const inbox = useBusinessResource(
    businessId && isPartner
      ? `/api/v1/businesses/${encodeURIComponent(businessId)}/approval-inbox`
      : null,
    parseApprovalInbox,
    token,
  );

  const actions = useMemo(
    () => (inbox.state.status === "ready" ? actionItemsFromInbox(inbox.state.data) : []),
    [inbox.state],
  );
  const updates = useMemo(() => {
    if (feed.state.status !== "ready") return [];
    const all = feed.state.data.notifications;
    return filter === "unread" ? all.filter((n) => n.readAt === null) : all;
  }, [feed.state, filter]);
  const unread = feed.state.status === "ready" ? feed.state.data.unreadCount : 0;

  const markAllRead = () => {
    if (!businessId) return;
    markRead(request, communicationPaths.notificationsRead(businessId));
    setTimeout(reload, 600);
  };

  const showUpdates = filter !== "approvals";
  const showActions = filter !== "unread" && isPartner;

  return (
    <ScreenContainer
      contentStyle={styles.content}
      refreshControl={
        <RefreshControl
          refreshing={feed.isRefreshing}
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
            Notifications
          </Text>
          <Text style={styles.subtitle}>
            {unread > 0 ? `${unread} unread` : "Stay updated with your business"}
          </Text>
        </View>
        {unread > 0 ? (
          <Pressable
            onPress={markAllRead}
            accessibilityRole="button"
            accessibilityLabel="Mark all as read"
            hitSlop={8}
          >
            <Text style={styles.link}>Mark all read</Text>
          </Pressable>
        ) : null}
      </View>

      <View style={styles.chips} accessibilityRole="tablist">
        {FILTERS.filter((f) => f.id !== "approvals" || isPartner).map((f) => {
          const selected = filter === f.id;
          return (
            <Pressable
              key={f.id}
              onPress={() => setFilter(f.id)}
              accessibilityRole="tab"
              accessibilityState={{ selected }}
              style={[styles.chip, selected && styles.chipSelected]}
            >
              <Text style={[styles.chipText, selected && styles.chipTextSelected]}>{f.label}</Text>
            </Pressable>
          );
        })}
      </View>

      {showActions ? (
        <View style={styles.group}>
          <Text style={styles.section}>Needs your attention</Text>
          {inbox.state.status === "loading" ? (
            <LoadingState message="Loading..." />
          ) : inbox.state.status === "error" ? (
            <ErrorState message={inbox.state.message} onRetry={reload} />
          ) : actions.length === 0 ? (
            <Text style={styles.quiet}>No expenses are waiting for your approval.</Text>
          ) : (
            <View style={styles.list}>
              {actions.map((item) => (
                <Pressable
                  key={item.key}
                  onPress={() =>
                    router.push({
                      pathname: "/approvals/[expenseId]",
                      params: { expenseId: item.expenseId },
                    })
                  }
                  accessibilityRole="button"
                  accessibilityLabel={`${item.title}: ${item.description}, ${formatMoney(item.amount, item.currency)}`}
                  style={({ pressed }) => [styles.row, pressed && styles.pressed]}
                >
                  <View style={styles.rowIcon}>
                    <Ionicons name="checkmark-circle-outline" size={24} color={colors.brandPrimary} />
                  </View>
                  <View style={styles.flex}>
                    <Text style={styles.rowTitle}>{item.title}</Text>
                    <Text style={styles.rowDesc} numberOfLines={2}>
                      {item.description} · {formatMoney(item.amount, item.currency)}
                    </Text>
                  </View>
                  <Text style={styles.time}>{formatRelativeTime(item.occurredAt)}</Text>
                </Pressable>
              ))}
            </View>
          )}
        </View>
      ) : null}

      {showUpdates ? (
        <View style={styles.group}>
          <Text style={styles.section}>Updates</Text>
          {feed.state.status === "loading" ? (
            <LoadingState message="Loading..." />
          ) : feed.state.status === "forbidden" ? (
            <Notice tone="warning" title="No access" message={feed.state.message} />
          ) : feed.state.status === "error" ? (
            <ErrorState message={feed.state.message} onRetry={reload} />
          ) : updates.length === 0 ? (
            <EmptyState
              icon="notifications-off-outline"
              title={filter === "unread" ? "Nothing unread" : "No updates yet"}
              description="New announcements and updates will show up here."
            />
          ) : (
            <View style={styles.list}>
              {updates.map((n) => (
                <Pressable
                  key={n.id}
                  onPress={() => {
                    if (businessId && n.readAt === null) {
                      markRead(request, communicationPaths.notificationsRead(businessId), {
                        ids: [n.id],
                      });
                    }
                    if (n.linkType === "stock_request" && n.linkId) {
                      router.push(`/stock-requests/${n.linkId}`);
                    }
                    if (n.linkType === "daily_closing" && n.linkId) {
                      router.push(`/closing/${n.linkId}`);
                    }
                    if (n.linkType === "cash_handover" && n.linkId) {
                      router.push(`/handover/${n.linkId}`);
                    }
                    if (n.linkType === "announcement" && n.linkId) {
                      router.push({
                        pathname: "/communication/announcements/[announcementId]",
                        params: { announcementId: n.linkId },
                      });
                    }
                  }}
                  accessibilityRole="button"
                  accessibilityLabel={`${n.readAt === null ? "Unread. " : ""}${n.title}`}
                  style={({ pressed }) => [styles.row, pressed && styles.pressed]}
                >
                  <View style={styles.rowIcon}>
                    <Ionicons name="megaphone-outline" size={22} color={colors.brandPrimary} />
                  </View>
                  <View style={styles.flex}>
                    <Text style={[styles.rowTitle, n.readAt === null && styles.bold]} numberOfLines={2}>
                      {n.title}
                    </Text>
                    {n.body ? <Text style={styles.rowDesc}>{n.body}</Text> : null}
                  </View>
                  <View style={styles.right}>
                    <Text style={styles.time}>{formatRelativeTime(n.createdAt)}</Text>
                    {n.readAt === null ? <View style={styles.dot} /> : null}
                  </View>
                </Pressable>
              ))}
            </View>
          )}
        </View>
      ) : null}
    </ScreenContainer>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  content: { gap: spacing.lg },
  titleRow: { flexDirection: "row", alignItems: "center", gap: spacing.md },
  title: { ...typography.display, color: colors.textPrimary },
  subtitle: { ...typography.body, color: colors.textSecondary },
  link: { ...typography.label, color: colors.brandPrimary },
  chips: { flexDirection: "row", gap: spacing.sm },
  chip: {
    minHeight: 40,
    paddingHorizontal: spacing.lg,
    borderRadius: radius.pill,
    borderWidth: 1,
    borderColor: colors.border,
    backgroundColor: colors.surface,
    justifyContent: "center",
  },
  chipSelected: { backgroundColor: colors.brandPrimary, borderColor: colors.brandPrimary },
  chipText: { ...typography.label, color: colors.textPrimary },
  chipTextSelected: { color: colors.textOnBrand },
  group: { gap: spacing.sm },
  section: { ...typography.h3, color: colors.textPrimary },
  quiet: { ...typography.body, color: colors.textSecondary },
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
  rowIcon: {
    width: 40,
    height: 40,
    borderRadius: 20,
    backgroundColor: colors.brandPrimarySoft,
    alignItems: "center",
    justifyContent: "center",
  },
  rowTitle: { ...typography.bodyMedium, color: colors.textPrimary },
  bold: { fontWeight: "700" },
  rowDesc: { ...typography.caption, color: colors.textSecondary },
  right: { alignItems: "flex-end", gap: spacing.xs },
  time: { ...typography.caption, color: colors.textMuted },
  dot: { width: 10, height: 10, borderRadius: 5, backgroundColor: colors.brandPrimary },
});
