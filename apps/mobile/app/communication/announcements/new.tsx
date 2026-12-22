import { useState } from "react";
import { StyleSheet, Text, View } from "react-native";
import { useRouter } from "expo-router";
import { Notice, ScreenContainer } from "@/components/ui";
import {
  describeCommunicationError,
  newClientId,
  publishAnnouncementRequest,
} from "@/features/communication/api";
import { AnnouncementForm } from "@/features/communication/AnnouncementForm";
import { useCommunicationContext } from "@/features/communication/hooks";
import { ExpenseScreenHeader } from "@/features/expenses/components";
import { useSafeBack } from "@/hooks/use-safe-back";
import { colors, spacing, typography } from "@/theme";

/** Announcements · create. Only partners and managers can publish. */
export default function NewAnnouncementScreen() {
  const router = useRouter();
  const goBack = useSafeBack("/communication/announcements");
  const { businessId, canPublish, request } = useCommunicationContext();
  // Same id for retries of this form, so a double tap or resend can't publish twice.
  const [clientRequestId] = useState(newClientId);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [queued, setQueued] = useState(false);

  return (
    <ScreenContainer contentStyle={styles.content} keyboardAware>
      <ExpenseScreenHeader onBack={goBack} />
      <Text style={styles.title} accessibilityRole="header">
        New announcement
      </Text>
      {!canPublish ? (
        <Notice
          tone="warning"
          message="Only partners and managers can publish announcements."
        />
      ) : queued ? (
        <View style={styles.content}>
          <Notice
            tone="info"
            title="Saved on this phone"
            message="You're offline. This announcement is not published yet. It will go out automatically when you're back online."
          />
        </View>
      ) : (
        <AnnouncementForm
          initial={{ title: "", body: "", priority: "normal" }}
          submitLabel="Publish announcement"
          busy={busy}
          error={error}
          onSubmit={(values) => {
            if (!businessId) return;
            setBusy(true);
            setError(null);
            publishAnnouncementRequest(request, {
              businessId,
              clientRequestId,
              title: values.title.trim(),
              body: values.body.trim(),
              priority: values.priority,
            })
              .then((outcome) => {
                if (outcome.kind === "sent") router.replace("/communication/announcements");
                else setQueued(true);
              })
              .catch((caught: unknown) => setError(describeCommunicationError(caught)))
              .finally(() => setBusy(false));
          }}
        />
      )}
    </ScreenContainer>
  );
}

const styles = StyleSheet.create({
  content: { gap: spacing.lg },
  title: { ...typography.display, color: colors.textPrimary },
});
