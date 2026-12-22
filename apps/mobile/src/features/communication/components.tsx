import { StyleSheet, Text, View } from "react-native";
import { colors, typography } from "@/theme";

export function Avatar({ label, size = 44 }: { label: string; size?: number }) {
  return (
    <View
      style={[styles.avatar, { width: size, height: size, borderRadius: size / 2 }]}
      importantForAccessibility="no"
    >
      <Text style={styles.avatarText}>{label}</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  avatar: {
    backgroundColor: colors.brandPrimary,
    alignItems: "center",
    justifyContent: "center",
  },
  avatarText: {
    ...typography.label,
    color: colors.textOnBrand,
  },
});
