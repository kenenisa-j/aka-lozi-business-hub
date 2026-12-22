import { useState } from "react";
import { Alert, Image, Pressable, StyleSheet, Text, View } from "react-native";
import { useRouter } from "expo-router";
import { Ionicons } from "@expo/vector-icons";
import { Button, Notice, ScreenContainer } from "@/components/ui";
import { ExpenseScreenHeader } from "@/features/expenses/components";
import { expenseDraftStore, useExpenseDraft } from "@/features/expenses/draft-store";
import {
  deleteLocalReceipt,
  MAX_RECEIPTS_PER_EXPENSE,
  pickReceiptPhoto,
  ReceiptPhotoError,
  saveReceiptPhoto,
} from "@/features/expenses/receipts";
import { colors, radius, spacing, typography } from "@/theme";

/**
 * Section 3 · Page 12 — Add Receipt / Attach Photo.
 *
 * Photos are compressed and kept on this phone with the expense draft. They
 * are sent to AKA LOZI together with the expense (before it goes for
 * approval), also when the expense was saved offline.
 */
export default function AddReceiptScreen() {
  const router = useRouter();
  const draft = useExpenseDraft();
  const [busy, setBusy] = useState<null | "camera" | "library">(null);
  const [error, setError] = useState<string | null>(null);
  const goBack = () => (router.canGoBack() ? router.back() : router.replace("/(tabs)/expenses"));

  const receipts = draft?.receipts ?? [];
  const full = receipts.length >= MAX_RECEIPTS_PER_EXPENSE;

  const add = async (source: "camera" | "library") => {
    if (busy || !draft || full) return;
    setBusy(source);
    setError(null);
    try {
      const uri = await pickReceiptPhoto(source);
      if (!uri) return;
      const receipt = await saveReceiptPhoto(uri);
      expenseDraftStore.addReceipt(receipt);
    } catch (caught) {
      setError(
        caught instanceof ReceiptPhotoError
          ? caught.message
          : "Couldn't add this photo. Please try again.",
      );
    } finally {
      setBusy(null);
    }
  };

  const remove = (clientUploadId: string, localUri: string, uploaded: boolean) => {
    if (uploaded) {
      Alert.alert(
        "Already sent",
        "This receipt is already attached to the expense in AKA LOZI. To remove it, open the expense details.",
      );
      return;
    }
    Alert.alert("Remove this photo?", "It hasn't been sent yet.", [
      { text: "Keep", style: "cancel" },
      {
        text: "Remove",
        style: "destructive",
        onPress: () => {
          expenseDraftStore.removeReceipt(clientUploadId);
          deleteLocalReceipt(localUri);
        },
      },
    ]);
  };

  if (!draft) {
    return (
      <ScreenContainer contentStyle={styles.content}>
        <ExpenseScreenHeader onBack={goBack} />
        <Notice
          tone="info"
          title="No expense in progress"
          message="Start a new expense first, then add its receipt."
        />
        <Button label="Back" onPress={goBack} />
      </ScreenContainer>
    );
  }

  return (
    <ScreenContainer contentStyle={styles.content}>
      <ExpenseScreenHeader onBack={goBack} />
      <Text style={styles.title} accessibilityRole="header">
        Add Receipt
      </Text>

      <View style={styles.actions}>
        <Pressable
          onPress={() => void add("camera")}
          disabled={busy !== null || full}
          accessibilityRole="button"
          accessibilityLabel="Take a photo of the receipt"
          style={({ pressed }) => [
            styles.dropzone,
            pressed && styles.pressed,
            (busy !== null || full) && styles.disabled,
          ]}
        >
          <Ionicons name="camera" size={36} color={colors.brandPrimary} />
          <Text style={styles.dropText}>{busy === "camera" ? "Opening..." : "Take photo"}</Text>
        </Pressable>
        <Pressable
          onPress={() => void add("library")}
          disabled={busy !== null || full}
          accessibilityRole="button"
          accessibilityLabel="Choose a receipt photo from the gallery"
          style={({ pressed }) => [
            styles.dropzone,
            pressed && styles.pressed,
            (busy !== null || full) && styles.disabled,
          ]}
        >
          <Ionicons name="images" size={36} color={colors.brandPrimary} />
          <Text style={styles.dropText}>
            {busy === "library" ? "Opening..." : "Choose from gallery"}
          </Text>
        </Pressable>
      </View>

      {error ? <Notice tone="error" title="Photo not added" message={error} /> : null}

      {receipts.length > 0 ? (
        <View style={styles.grid}>
          {receipts.map((receipt) => (
            <View key={receipt.clientUploadId} style={styles.thumbWrap}>
              <Image
                source={{ uri: receipt.localUri }}
                style={styles.thumb}
                accessibilityLabel="Receipt photo"
              />
              <Text style={styles.thumbStatus}>
                {receipt.uploaded ? "Sent" : "Not sent yet"}
              </Text>
              <Pressable
                onPress={() => remove(receipt.clientUploadId, receipt.localUri, receipt.uploaded)}
                accessibilityRole="button"
                accessibilityLabel="Remove this photo"
                hitSlop={8}
                style={styles.removeButton}
              >
                <Ionicons name="close" size={16} color={colors.textOnBrand} />
              </Pressable>
            </View>
          ))}
        </View>
      ) : null}

      <Notice
        tone="info"
        title={
          receipts.length === 0
            ? "Receipts are optional"
            : `${receipts.length} photo${receipts.length === 1 ? "" : "s"} added`
        }
        message="Photos are kept on this phone and sent with the expense, also if you're offline now. Keep the paper receipt until the expense is approved."
      />

      <View style={styles.formats}>
        <Text style={styles.formatsTitle}>Supported</Text>
        <Text style={styles.formatsText}>
          Photos (JPG, PNG). Up to {MAX_RECEIPTS_PER_EXPENSE} per expense.
        </Text>
      </View>

      <Button label="Done" onPress={goBack} style={styles.primary} />
    </ScreenContainer>
  );
}

const styles = StyleSheet.create({
  content: {
    flexGrow: 1,
    gap: spacing.xl,
  },
  title: {
    ...typography.display,
    color: colors.textPrimary,
    textAlign: "center",
  },
  actions: {
    flexDirection: "row",
    gap: spacing.md,
  },
  dropzone: {
    flex: 1,
    minHeight: 130,
    alignItems: "center",
    justifyContent: "center",
    gap: spacing.sm,
    borderRadius: radius.lg,
    borderWidth: 1,
    borderStyle: "dashed",
    borderColor: colors.brandBorder,
    backgroundColor: colors.brandPrimarySoft,
  },
  pressed: {
    opacity: 0.8,
  },
  disabled: {
    opacity: 0.5,
  },
  dropText: {
    ...typography.label,
    color: colors.brandPrimary,
    textAlign: "center",
  },
  grid: {
    flexDirection: "row",
    flexWrap: "wrap",
    gap: spacing.md,
  },
  thumbWrap: {
    width: 96,
    gap: 4,
  },
  thumb: {
    width: 96,
    height: 120,
    borderRadius: radius.md,
    backgroundColor: colors.surfaceMuted,
  },
  thumbStatus: {
    ...typography.caption,
    color: colors.textSecondary,
    textAlign: "center",
  },
  removeButton: {
    position: "absolute",
    top: 4,
    right: 4,
    width: 24,
    height: 24,
    borderRadius: 12,
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: "rgba(0,0,0,0.6)",
  },
  formats: {
    alignItems: "center",
    gap: 2,
  },
  formatsTitle: {
    ...typography.label,
    color: colors.textPrimary,
  },
  formatsText: {
    ...typography.caption,
    color: colors.textSecondary,
  },
  primary: {
    minHeight: 52,
    marginTop: "auto",
  },
});
