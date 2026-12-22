import { StyleSheet, View } from "react-native";
import { Ionicons } from "@expo/vector-icons";
import { colors } from "@/theme";

/** "Check your inbox" illustration: envelope with a confirmation badge. Decorative. */
export function InboxIllustration() {
  return (
    <View
      style={styles.halo}
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
    >
      <Ionicons name="mail" size={104} color={colors.brandPrimary} />
      <View style={styles.badge}>
        <Ionicons name="checkmark" size={26} color={colors.textOnBrand} />
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  halo: {
    width: 180,
    height: 150,
    borderRadius: 90,
    backgroundColor: colors.waveSageLight,
    alignItems: "center",
    justifyContent: "center",
    alignSelf: "center",
  },
  badge: {
    position: "absolute",
    right: 30,
    bottom: 26,
    width: 40,
    height: 40,
    borderRadius: 20,
    backgroundColor: colors.brandPrimary,
    borderWidth: 3,
    borderColor: colors.background,
    alignItems: "center",
    justifyContent: "center",
  },
});
