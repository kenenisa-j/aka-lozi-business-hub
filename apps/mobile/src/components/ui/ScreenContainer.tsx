import type { ReactElement, ReactNode } from "react";
import {
  KeyboardAvoidingView,
  Platform,
  ScrollView,
  StyleSheet,
  View,
  type RefreshControlProps,
  type ViewStyle,
} from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { SyncStatusBar } from "@/offline/SyncStatusBar";
import { colors, spacing } from "@/theme";

interface ScreenContainerProps {
  children: ReactNode;
  scrollable?: boolean;
  keyboardAware?: boolean;
  contentStyle?: ViewStyle;
  edges?: readonly ("top" | "right" | "bottom" | "left")[];
  /** Pull-to-refresh control (scrollable screens only). */
  refreshControl?: ReactElement<RefreshControlProps>;
}

export function ScreenContainer({
  children,
  scrollable = true,
  keyboardAware = false,
  contentStyle,
  refreshControl,
  // Android draws edge-to-edge (SDK 54+), so include the bottom edge to keep
  // content clear of the transparent navigation bar. The native SafeAreaView
  // pads only where it overlaps a system bar, so tab screens (which end above
  // the tab bar) receive no extra bottom padding.
  edges = ["top", "left", "right", "bottom"],
}: ScreenContainerProps) {
  const inner = scrollable ? (
    <ScrollView
      style={styles.flex}
      contentContainerStyle={[styles.scrollContent, contentStyle]}
      keyboardShouldPersistTaps="handled"
      showsVerticalScrollIndicator={false}
      refreshControl={refreshControl}
    >
      {children}
    </ScrollView>
  ) : (
    <View style={[styles.flex, styles.staticContent, contentStyle]}>
      {children}
    </View>
  );

  return (
    <SafeAreaView style={styles.safeArea} edges={edges}>
      <SyncStatusBar />
      {keyboardAware ? (
        <KeyboardAvoidingView
          style={styles.flex}
          behavior={Platform.OS === "ios" ? "padding" : undefined}
        >
          {inner}
        </KeyboardAvoidingView>
      ) : (
        inner
      )}
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safeArea: {
    flex: 1,
    backgroundColor: colors.background,
  },
  flex: {
    flex: 1,
  },
  scrollContent: {
    paddingHorizontal: spacing.lg,
    paddingTop: spacing.md,
    paddingBottom: spacing.xxl,
    gap: spacing.lg,
  },
  staticContent: {
    paddingHorizontal: spacing.lg,
    paddingTop: spacing.md,
    paddingBottom: spacing.lg,
  },
});
