import { useState } from "react";
import { StyleSheet, Text } from "react-native";
import { useLocalSearchParams, useRouter } from "expo-router";
import { Button, ErrorState, LoadingState, Notice, ScreenContainer } from "@/components/ui";
import { useBusinessResource } from "@/features/dashboard/use-business-resource";
import {
  communicationPaths,
  describeCommunicationError,
  editAnnouncementRequest,
} from "@/features/communication/api";
import { AnnouncementForm } from "@/features/communication/AnnouncementForm";
import { useCommunicationContext } from "@/features/communication/hooks";
import { parseAnnouncementDetails } from "@/features/communication/model";
import { ExpenseScreenHeader } from "@/features/expenses/components";
import { useSafeBack } from "@/hooks/use-safe-back";
import { colors, spacing, typography } from "@/theme";

/** Announcements · edit (also lets a publisher remove it from the list). */
export default function EditAnnouncementScreen() {
  const router = useRouter();
  const goBack = useSafeBack("/communication/announcements");
  const { announcementId } = useLocalSearchParams<{ announcementId: string }>();
  const { businessId, request } = useCommunicationContext();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [queued, setQueued] = useState(false);

  const details = useBusinessResource(
    businessId && announcementId
      ? communicationPaths.announcement(businessId, announcementId)
      : null,
    parseAnnouncementDetails,
    0,
  );

  const run = (
    changes: { title?: string; body?: string; priority?: "normal" | "important" | "urgent"; archived?: boolean },
    label: string,
    removed: boolean,
  ) => {
    if (!businessId || !announcementId) return;
    setBusy(true);
    setError(null);
    editAnnouncementRequest(request, { businessId, announcementId, label, ...changes })
      .then((outcome) => {
        if (outcome.kind === "queued") setQueued(true);
        else if (removed) router.replace("/communication/announcements");
        else goBack();
      })
      .catch((caught: unknown) => setError(describeCommunicationError(caught)))
      .finally(() => setBusy(false));
  };

  return (
    <ScreenContainer contentStyle={styles.content} keyboardAware>
      <ExpenseScreenHeader onBack={goBack} />
      <Text style={styles.title} accessibilityRole="header">
        Edit announcement
      </Text>
      {details.state.status === "loading" ? (
        <LoadingState message="Loading announcement..." />
      ) : details.state.status === "forbidden" ? (
        <Notice tone="warning" title="No access" message={details.state.message} />
      ) : details.state.status === "error" ? (
        <ErrorState message={details.state.message} />
      ) : !details.state.data.canManage ? (
        <Notice tone="warning" message="Only partners and managers can edit announcements." />
      ) : queued ? (
        <Notice
          tone="info"
          title="Saved on this phone"
          message="You're offline. Your change is not applied yet. It will go out automatically when you're back online."
        />
      ) : (
        <>
          <AnnouncementForm
            initial={{
              title: details.state.data.announcement.title,
              body: details.state.data.announcement.body,
              priority: details.state.data.announcement.priority,
            }}
            submitLabel="Save changes"
            busy={busy}
            error={error}
            onSubmit={(values) =>
              run(
                {
                  title: values.title.trim(),
                  body: values.body.trim(),
                  priority: values.priority,
                },
                values.title.trim(),
                false,
              )
            }
          />
          <Button
            label="Remove from announcements"
            variant="outline"
            disabled={busy}
            onPress={() => run({ archived: true }, details.state.status === "ready" ? details.state.data.announcement.title : "Announcement", true)}
          />
        </>
      )}
    </ScreenContainer>
  );
}

const styles = StyleSheet.create({
  content: { gap: spacing.lg },
  title: { ...typography.display, color: colors.textPrimary },
});
