import { useRef, useState } from "react";
import { StyleSheet, Text, View } from "react-native";
import { useLocalSearchParams, useRouter } from "expo-router";
import { Ionicons } from "@expo/vector-icons";
import {
  Button,
  Input,
  Notice,
  ScreenContainer,
  BrandHeader,
} from "@/components/ui";
import { useSafeBack } from "@/hooks/use-safe-back";
import { useAuth } from "@/features/auth/AuthProvider";
import {
  REJECTION_REASON_MAX,
  describeDecisionError,
  parseApprovalDecisionResponse,
  validateRejectionReason,
  type ApprovalDecisionResponse,
} from "@/features/approvals/parsers";
import { formatMoney, humanizeEnum } from "@/lib/format";
import { connectivity } from "@/offline/connectivity";
import { queueExpenseDecision } from "@/offline/queue-actions";
import { ApiClientError } from "@/services/api-client";
import { colors, spacing, typography } from "@/theme";

/**
 * Section 4 · Page 18 — Reject with Reason.
 * POST expenses/{id}/reject with { approvalRoundId, expenseRevisionNumber, comment }.
 * The backend makes any single rejection final for the revision.
 */
export default function RejectWithReasonScreen() {
  const router = useRouter();
  const goBack = useSafeBack("/(tabs)/approvals");
  const params = useLocalSearchParams<{
    expenseId?: string;
    approvalRoundId?: string;
    revisionNumber?: string;
    referenceNumber?: string;
    amount?: string;
    currency?: string;
  }>();
  const { activeMembership, authorizedRequest } = useAuth();

  const [reason, setReason] = useState("");
  const [fieldError, setFieldError] = useState<string | null>(null);
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const submittingRef = useRef(false);
  const [result, setResult] = useState<ApprovalDecisionResponse | null>(null);
  const [queued, setQueued] = useState(false);

  const businessId = activeMembership?.businessId ?? null;
  const expenseId = params.expenseId ?? null;
  const approvalRoundId = params.approvalRoundId ?? null;
  const revisionNumber = Number.parseInt(params.revisionNumber ?? "", 10);

  const handleReject = async () => {
    if (submittingRef.current) return;

    const trimmed = reason.trim();
    const reasonError = validateRejectionReason(reason);
    if (reasonError) {
      setFieldError(reasonError);
      return;
    }
    if (
      !businessId ||
      !expenseId ||
      !approvalRoundId ||
      !Number.isFinite(revisionNumber)
    ) {
      setSubmitError("Missing approval round context. Go back and reload.");
      return;
    }

    submittingRef.current = true;
    setFieldError(null);
    setSubmitError(null);
    setSubmitting(true);

    const queue = () => {
      queueExpenseDecision({
        businessId,
        expenseId,
        approvalRoundId,
        expenseRevisionNumber: revisionNumber,
        decision: "reject",
        comment: trimmed,
        referenceNumber: params.referenceNumber ?? "",
        amount: params.amount ?? "0",
        currency: params.currency ?? "ETB",
      });
      setQueued(true);
    };

    try {
      if (!connectivity.get().online) {
        queue();
        return;
      }
      const raw = await authorizedRequest(
        `/api/v1/businesses/${encodeURIComponent(businessId)}/expenses/${encodeURIComponent(expenseId)}/reject`,
        {
          method: "POST",
          body: {
            approvalRoundId,
            expenseRevisionNumber: revisionNumber,
            comment: trimmed,
          },
        },
      );
      setResult(parseApprovalDecisionResponse(raw));
    } catch (error) {
      if (error instanceof ApiClientError && error.isConnectivityError) {
        // An identical repeated rejection is treated as the same decision.
        queue();
        return;
      }
      setSubmitError(describeDecisionError(error));
    } finally {
      submittingRef.current = false;
      setSubmitting(false);
    }
  };

  if (queued) {
    return (
      <ScreenContainer>
        <View style={styles.heroCenter}>
          <View style={styles.rejectCircle}>
            <Ionicons name="cloud-offline-outline" size={40} color={colors.danger} />
          </View>
          <Text style={styles.title} accessibilityRole="header">
            Rejection Not Sent Yet
          </Text>
          <Text style={styles.subtitle}>
            You&apos;re offline. Your rejection of {params.referenceNumber ?? "this expense"} and your
            reason are saved on this phone and will be sent automatically when you&apos;re back
            online. It doesn&apos;t count until AKA LOZI receives it.
          </Text>
        </View>
        <Button
          label="Back to Approvals"
          onPress={() => router.dismissTo("/(tabs)/approvals")}
          variant="primary"
        />
      </ScreenContainer>
    );
  }

  if (result) {
    return (
      <ScreenContainer>
        <View style={styles.heroCenter}>
          <View style={styles.rejectCircle}>
            <Ionicons name="close" size={40} color={colors.danger} />
          </View>
          <Text style={styles.title} accessibilityRole="header">
            {result.idempotent ? "Rejection Already Recorded" : "Expense Rejected"}
          </Text>
          <Text style={styles.subtitle}>
            {params.referenceNumber ?? "The expense"} is now &ldquo;
            {humanizeEnum(result.expenseStatus)}&rdquo;. A rejection by any founder stops
            this expense. The person who created it can edit it and send it again.
          </Text>
        </View>
        <Button
          label="Back to Approvals"
          onPress={() => router.dismissTo("/(tabs)/approvals")}
          variant="primary"
        />
      </ScreenContainer>
    );
  }

  return (
    <ScreenContainer keyboardAware>
      <BrandHeader onBack={submitting ? undefined : goBack} />

      <View style={styles.heroCenter}>
        <View style={styles.rejectCircle}>
          <Ionicons name="close" size={40} color={colors.danger} />
        </View>
        <Text style={styles.title}>Reject Expense</Text>
        <Text style={styles.subtitle}>
          Please provide a reason for rejection.
          {params.referenceNumber
            ? ` Rejecting ${params.referenceNumber}${
                params.amount
                  ? ` (${formatMoney(params.amount, params.currency ?? "ETB")})`
                  : ""
              } blocks this request for all founders.`
            : " Any founder rejection blocks the request."}
        </Text>
      </View>

      <Input
        label="Reason *"
        value={reason}
        onChangeText={(text) => {
          setReason(text);
          if (fieldError) setFieldError(null);
        }}
        placeholder="e.g. Receipt is unclear or amount needs correction..."
        multiline
        numberOfLines={4}
        textAlignVertical="top"
        style={styles.reasonInput}
        errorText={fieldError ?? undefined}
        helperText={`${reason.trim().length} / ${REJECTION_REASON_MAX}`}
        maxLength={REJECTION_REASON_MAX}
        editable={!submitting}
      />

      {submitError ? <Notice tone="error" message={submitError} /> : null}

      <View style={styles.actions}>
        <Button
          label="Reject Request"
          onPress={() => void handleReject()}
          variant="primary"
          loading={submitting}
          disabled={submitting}
        />
        <Button
          label="Cancel"
          onPress={goBack}
          variant="outline"
          disabled={submitting}
        />
      </View>
    </ScreenContainer>
  );
}

const styles = StyleSheet.create({
  pressed: {
    opacity: 0.78,
  },
  heroCenter: {
    alignItems: "center",
    gap: spacing.sm,
    paddingVertical: spacing.md,
  },
  rejectCircle: {
    width: 84,
    height: 84,
    borderRadius: 42,
    backgroundColor: colors.dangerSoft,
    alignItems: "center",
    justifyContent: "center",
    marginBottom: spacing.xs,
  },
  title: {
    ...typography.h1,
    color: colors.textPrimary,
    textAlign: "center",
  },
  subtitle: {
    ...typography.body,
    color: colors.textSecondary,
    textAlign: "center",
    paddingHorizontal: spacing.sm,
  },
  reasonInput: {
    minHeight: 112,
    paddingTop: spacing.md,
  },
  actions: {
    gap: spacing.md,
    marginTop: spacing.sm,
  },
});
