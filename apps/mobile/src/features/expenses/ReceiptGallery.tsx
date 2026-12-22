import { useEffect, useRef, useState } from "react";
import {
  ActivityIndicator,
  Alert,
  Image,
  Modal,
  Pressable,
  StyleSheet,
  Text,
  View,
} from "react-native";
import { Ionicons } from "@expo/vector-icons";
import { Notice } from "@/components/ui";
import { useAuth } from "@/features/auth/AuthProvider";
import { useBusinessResource } from "@/features/dashboard/use-business-resource";
import {
  deleteLocalReceipt,
  MAX_RECEIPTS_PER_EXPENSE,
  parseReceiptList,
  parseReceiptPhoto,
  pickReceiptPhoto,
  ReceiptPhotoError,
  receiptsPath,
  removeReceipt,
  type ReceiptAttachment,
  saveReceiptPhoto,
} from "@/features/expenses/receipts";
import { connectivity } from "@/offline/connectivity";
import { outbox, useOutbox } from "@/offline/outbox";
import { syncNow } from "@/offline/SyncEngine";
import { ApiClientError } from "@/services/api-client";
import { colors, radius, spacing, typography } from "@/theme";

const LOCKED: readonly string[] = ["posted", "voided"];
const REMOVABLE: readonly string[] = ["draft", "pending_approval", "rejected"];

/**
 * Receipt photos of a saved expense: the ones AKA LOZI has, plus photos added
 * on this phone that are still waiting to be sent.
 */
export function ReceiptGallery({
  businessId,
  expenseId,
  referenceNumber,
  status,
  userId,
  reloadToken,
}: {
  businessId: string;
  expenseId: string;
  referenceNumber: string;
  /** Expense status, e.g. "pending_approval". */
  status: string;
  userId: string | null;
  reloadToken: number;
}) {
  const { authorizedRequest } = useAuth();
  const { entries } = useOutbox();
  const [localReload, setLocalReload] = useState(0);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [viewing, setViewing] = useState<ReceiptAttachment | null>(null);

  const list = useBusinessResource(
    receiptsPath(businessId, expenseId),
    parseReceiptList,
    reloadToken + localReload,
  );

  const waiting = entries.filter(
    (e) => e.operation.kind === "receipt.upload" && e.operation.expenseId === expenseId,
  );

  // When a waiting photo has been sent, refresh the list from AKA LOZI.
  const waitingCount = useRef(waiting.length);
  useEffect(() => {
    if (waiting.length < waitingCount.current) setLocalReload((n) => n + 1);
    waitingCount.current = waiting.length;
  }, [waiting.length]);

  const stored = list.state.status === "ready" ? list.state.data : [];
  const total = stored.length + waiting.length;
  const canAdd = !LOCKED.includes(status) && total < MAX_RECEIPTS_PER_EXPENSE;

  const add = async (source: "camera" | "library") => {
    setBusy(true);
    setMessage(null);
    try {
      const uri = await pickReceiptPhoto(source);
      if (!uri) return;
      const receipt = await saveReceiptPhoto(uri);
      outbox.enqueue({
        title: `Receipt for ${referenceNumber}`,
        subtitle: "Photo",
        operation: { kind: "receipt.upload", businessId, expenseId, referenceNumber, receipt },
      });
      void syncNow();
    } catch (caught) {
      setMessage(
        caught instanceof ReceiptPhotoError
          ? caught.message
          : "Couldn't add this photo. Please try again.",
      );
    } finally {
      setBusy(false);
    }
  };

  const chooseSource = () => {
    Alert.alert("Add receipt photo", undefined, [
      { text: "Take photo", onPress: () => void add("camera") },
      { text: "Choose from gallery", onPress: () => void add("library") },
      { text: "Cancel", style: "cancel" },
    ]);
  };

  const remove = (receipt: ReceiptAttachment) => {
    Alert.alert("Remove this receipt?", "It will be removed from the expense for everyone.", [
      { text: "Keep", style: "cancel" },
      {
        text: "Remove",
        style: "destructive",
        onPress: async () => {
          if (!connectivity.get().online) {
            setMessage("You're offline. Connect to remove a receipt.");
            return;
          }
          try {
            await removeReceipt(authorizedRequest, businessId, expenseId, receipt.id);
            setViewing(null);
            setLocalReload((n) => n + 1);
          } catch (caught) {
            setMessage(
              caught instanceof ApiClientError
                ? caught.message.replace(/^(Conflict|Forbidden|Not found):\s*/i, "")
                : "Couldn't remove the receipt. Please try again.",
            );
          }
        },
      },
    ]);
  };

  const discardWaiting = (id: string, localUri: string) => {
    Alert.alert("Remove this photo?", "It hasn't been sent yet.", [
      { text: "Keep", style: "cancel" },
      {
        text: "Remove",
        style: "destructive",
        onPress: () => {
          outbox.discard(id);
          deleteLocalReceipt(localUri);
        },
      },
    ]);
  };

  return (
    <View style={styles.wrap}>
      {list.state.status === "loading" && waiting.length === 0 ? (
        <ActivityIndicator color={colors.brandPrimary} />
      ) : null}

      {total === 0 && list.state.status !== "loading" ? (
        <View style={styles.empty}>
          <Ionicons name="document-attach-outline" size={22} color={colors.textMuted} />
          <Text style={styles.emptyText}>
            {list.state.status === "error"
              ? list.state.message
              : "No receipt attached yet."}
          </Text>
        </View>
      ) : null}

      {total > 0 ? (
        <View style={styles.grid}>
          {stored.map((receipt) => (
            <StoredThumb
              key={receipt.id}
              businessId={businessId}
              receipt={receipt}
              onPress={() => setViewing(receipt)}
            />
          ))}
          {waiting.map((entry) =>
            entry.operation.kind === "receipt.upload" ? (
              <Pressable
                key={entry.id}
                onPress={() =>
                  entry.operation.kind === "receipt.upload" &&
                  discardWaiting(entry.id, entry.operation.receipt.localUri)
                }
                accessibilityRole="button"
                accessibilityLabel="Receipt photo not sent yet"
                style={styles.thumbWrap}
              >
                <Image source={{ uri: entry.operation.receipt.localUri }} style={styles.thumb} />
                <Text style={[styles.thumbStatus, entry.status !== "pending" && entry.status !== "syncing" && styles.thumbProblem]}>
                  {entry.status === "syncing"
                    ? "Sending..."
                    : entry.status === "pending"
                      ? "Not sent yet"
                      : "Not sent"}
                </Text>
              </Pressable>
            ) : null,
          )}
        </View>
      ) : null}

      {waiting.some((e) => e.status === "failed" || e.status === "conflict") ? (
        <Notice
          tone="warning"
          title="A photo couldn't be sent"
          message={
            waiting.find((e) => e.message)?.message ??
            "Open Sync & Offline to try again or remove it."
          }
        />
      ) : null}

      {message ? <Notice tone="error" message={message} /> : null}

      {canAdd ? (
        <Pressable
          onPress={chooseSource}
          disabled={busy}
          accessibilityRole="button"
          accessibilityLabel="Add receipt photo"
          style={({ pressed }) => [styles.addButton, (pressed || busy) && styles.pressed]}
        >
          {busy ? (
            <ActivityIndicator color={colors.brandPrimary} />
          ) : (
            <Ionicons name="camera-outline" size={18} color={colors.brandPrimary} />
          )}
          <Text style={styles.addText}>Add receipt photo</Text>
        </Pressable>
      ) : null}

      <Modal
        visible={viewing !== null}
        animationType="fade"
        transparent
        onRequestClose={() => setViewing(null)}
      >
        <View style={styles.viewer}>
          {viewing ? <FullPhoto businessId={businessId} receipt={viewing} /> : null}
          <View style={styles.viewerActions}>
            {viewing &&
            viewing.uploadedByUserId === userId &&
            REMOVABLE.includes(status) ? (
              <Pressable
                onPress={() => remove(viewing)}
                accessibilityRole="button"
                style={styles.viewerButton}
              >
                <Ionicons name="trash-outline" size={18} color={colors.textOnBrand} />
                <Text style={styles.viewerButtonText}>Remove</Text>
              </Pressable>
            ) : null}
            <Pressable
              onPress={() => setViewing(null)}
              accessibilityRole="button"
              style={styles.viewerButton}
            >
              <Ionicons name="close" size={18} color={colors.textOnBrand} />
              <Text style={styles.viewerButtonText}>Close</Text>
            </Pressable>
          </View>
        </View>
      </Modal>
    </View>
  );
}

function usePhoto(businessId: string, receipt: ReceiptAttachment) {
  const photo = useBusinessResource(
    receiptsPath(businessId, receipt.expenseId, receipt.id),
    parseReceiptPhoto,
    0,
  );
  return photo.state.status === "ready"
    ? { uri: `data:${photo.state.data.contentType};base64,${photo.state.data.dataBase64}` }
    : photo.state.status === "loading"
      ? "loading"
      : null;
}

function StoredThumb({
  businessId,
  receipt,
  onPress,
}: {
  businessId: string;
  receipt: ReceiptAttachment;
  onPress: () => void;
}) {
  const source = usePhoto(businessId, receipt);
  return (
    <Pressable
      onPress={onPress}
      accessibilityRole="button"
      accessibilityLabel="Open receipt photo"
      style={styles.thumbWrap}
    >
      {source && source !== "loading" ? (
        <Image source={source} style={styles.thumb} />
      ) : (
        <View style={[styles.thumb, styles.thumbPlaceholder]}>
          {source === "loading" ? (
            <ActivityIndicator color={colors.brandPrimary} />
          ) : (
            <Ionicons name="image-outline" size={22} color={colors.textMuted} />
          )}
        </View>
      )}
      <Text style={styles.thumbStatus}>Attached</Text>
    </Pressable>
  );
}

function FullPhoto({ businessId, receipt }: { businessId: string; receipt: ReceiptAttachment }) {
  const source = usePhoto(businessId, receipt);
  if (source === "loading") return <ActivityIndicator color={colors.textOnBrand} />;
  if (!source) {
    return (
      <Text style={styles.viewerText}>
        This photo isn&apos;t saved on your phone yet. Connect to view it.
      </Text>
    );
  }
  return <Image source={source} style={styles.full} resizeMode="contain" />;
}

const styles = StyleSheet.create({
  wrap: {
    gap: spacing.md,
  },
  empty: {
    flexDirection: "row",
    alignItems: "center",
    gap: spacing.sm,
    padding: spacing.md,
    borderRadius: radius.md,
    backgroundColor: colors.surfaceMuted,
  },
  emptyText: {
    ...typography.caption,
    color: colors.textSecondary,
    flex: 1,
  },
  grid: {
    flexDirection: "row",
    flexWrap: "wrap",
    gap: spacing.md,
  },
  thumbWrap: {
    width: 88,
    gap: 4,
  },
  thumb: {
    width: 88,
    height: 110,
    borderRadius: radius.md,
    backgroundColor: colors.surfaceMuted,
  },
  thumbPlaceholder: {
    alignItems: "center",
    justifyContent: "center",
  },
  thumbStatus: {
    ...typography.caption,
    color: colors.textSecondary,
    textAlign: "center",
  },
  thumbProblem: {
    color: colors.danger,
  },
  addButton: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: spacing.sm,
    minHeight: 44,
    borderRadius: radius.md,
    borderWidth: 1,
    borderStyle: "dashed",
    borderColor: colors.brandBorder,
    backgroundColor: colors.brandPrimarySoft,
  },
  pressed: {
    opacity: 0.7,
  },
  addText: {
    ...typography.label,
    color: colors.brandPrimary,
  },
  viewer: {
    flex: 1,
    backgroundColor: "rgba(0,0,0,0.92)",
    alignItems: "center",
    justifyContent: "center",
    padding: spacing.lg,
    gap: spacing.lg,
  },
  full: {
    width: "100%",
    height: "80%",
  },
  viewerText: {
    ...typography.body,
    color: colors.textOnBrand,
    textAlign: "center",
  },
  viewerActions: {
    flexDirection: "row",
    gap: spacing.md,
  },
  viewerButton: {
    flexDirection: "row",
    alignItems: "center",
    gap: spacing.xs,
    paddingHorizontal: spacing.lg,
    paddingVertical: spacing.sm,
    borderRadius: radius.md,
    backgroundColor: "rgba(255,255,255,0.15)",
  },
  viewerButtonText: {
    ...typography.label,
    color: colors.textOnBrand,
  },
});
