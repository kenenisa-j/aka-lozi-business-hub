import { useEffect } from "react";
import { StyleSheet, Text, View } from "react-native";
import { useLocalSearchParams, useRouter } from "expo-router";
import {
  Badge,
  Button,
  ErrorState,
  LoadingState,
  Notice,
  ScreenContainer,
} from "@/components/ui";
import { useBusinessResource } from "@/features/dashboard/use-business-resource";
import { communicationPaths, markRead } from "@/features/communication/api";
import {
  useCommunicationContext,
  useMembers,
  useReloadOnFocus,
  useWaitingAnnouncements,
} from "@/features/communication/hooks";
import { PRIORITY_LABELS, parseAnnouncementDetails } from "@/features/communication/model";
import { ExpenseScreenHeader } from "@/features/expenses/components";
import { useSafeBack } from "@/hooks/use-safe-back";
import { formatDateTime } from "@/lib/format";
import { colors, radius, spacing, typography } from "@/theme";

/** Announcements · details. Opening one marks it read for you. */
export default function AnnouncementDetailsScreen() {
  const router = useRouter();
  const goBack = useSafeBack("/communication/announcements");
  const { announcementId } = useLocalSearchParams<{ announcementId: string }>();
  const { businessId, request } = useCommunicationContext();
  const [token, reload] = useReloadOnFocus();
  const members = useMembers(businessId, token);
  const waiting = useWaitingAnnouncements(businessId).filter(
    (e) => e.operation.kind === "api.call" && e.operation.refId === announcementId,
  );

  const details = useBusinessResource(
    businessId && announcementId
      ? communicationPaths.announcement(businessId, announcementId)
      : null,
    parseAnnouncementDetails,
    token,
  );

  const readByMe = details.state.status === "ready" ? details.state.data.announcement.readByMe : true;
  useEffect(() => {
    if (businessId && announcementId && !readByMe) {
      markRead(request, communicationPaths.announcementRead(businessId, announcementId));
    }
  }, [businessId, announcementId, readByMe, request]);

  const data = details.state.status === "ready" ? details.state.data : null;

  return (
    <ScreenContainer contentStyle={styles.content}>
      <ExpenseScreenHeader onBack={goBack} />
      {details.state.status === "loading" ? (
        <LoadingState message="Loading announcement..." />
      ) : details.state.status === "forbidden" ? (
        <Notice tone="warning" title="No access" message={details.state.message} />
      ) : details.state.status === "error" ? (
        <ErrorState message={details.state.message} onRetry={reload} />
      ) : data ? (
        <>
          <View style={styles.badges}>
            {data.announcement.priority !== "normal" ? (
              <Badge
                label={PRIORITY_LABELS[data.announcement.priority]}
                tone={data.announcement.priority === "urgent" ? "danger" : "warning"}
              />
            ) : null}
          </View>
          <Text style={styles.title} accessibilityRole="header">
            {data.announcement.title}
          </Text>
          <Text style={styles.meta}>
            By {members.nameOf(data.announcement.authorUserId)} ·{" "}
            {formatDateTime(data.announcement.createdAt)}
          </Text>
          {data.announcement.updatedAt !== data.announcement.createdAt ? (
            <Text style={styles.meta}>Edited {formatDateTime(data.announcement.updatedAt)}</Text>
          ) : null}

          {waiting.length > 0 ? (
            <Notice
              tone="info"
              message="A change to this announcement is saved on this phone and will go out when you're back online."
            />
          ) : null}

          <View style={styles.bodyCard}>
            <Text style={styles.body} selectable>
              {data.announcement.body}
            </Text>
          </View>

          {data.readCount !== null ? (
            <Text style={styles.meta}>
              Read by {data.readCount} {data.readCount === 1 ? "person" : "people"}
            </Text>
          ) : null}

          {data.canManage ? (
            <Button
              label="Edit announcement"
              variant="outline"
              onPress={() =>
                router.push({
                  pathname: "/communication/announcements/edit/[announcementId]",
                  params: { announcementId: data.announcement.id },
                })
              }
            />
          ) : null}
        </>
      ) : null}
    </ScreenContainer>
  );
}

const styles = StyleSheet.create({
  content: { gap: spacing.md },
  badges: { flexDirection: "row", gap: spacing.xs },
  title: { ...typography.display, color: colors.textPrimary },
  meta: { ...typography.caption, color: colors.textSecondary },
  bodyCard: {
    padding: spacing.lg,
    borderRadius: radius.lg,
    borderWidth: 1,
    borderColor: colors.border,
    backgroundColor: colors.surface,
  },
  body: { ...typography.body, color: colors.textPrimary },
});
