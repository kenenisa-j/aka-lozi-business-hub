import { StyleSheet, View } from "react-native";
import { Ionicons } from "@expo/vector-icons";
import { colors, radius } from "@/theme";

const BARS = [
  { height: 46, color: colors.brandPrimary },
  { height: 72, color: colors.gold },
  { height: 98, color: colors.brandPrimary },
  { height: 128, color: colors.gold },
] as const;

const SKYLINE = [70, 110, 84, 132, 96, 120, 76] as const;

/**
 * Welcome-screen "business growth" illustration: faint skyline, rising
 * green/gold bars and a trend arrow. Built from views and the bundled icon
 * font (no image asset or SVG dependency). Decorative only.
 */
export function GrowthIllustration() {
  return (
    <View
      style={styles.container}
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
    >
      <View style={styles.skyline}>
        {SKYLINE.map((height, index) => (
          <View key={index} style={[styles.building, { height }]} />
        ))}
      </View>

      <View style={styles.chart}>
        {BARS.map((bar, index) => (
          <View
            key={index}
            style={[styles.bar, { height: bar.height, backgroundColor: bar.color }]}
          />
        ))}
      </View>

      <Ionicons name="trending-up" size={120} color={colors.brandPrimary} style={styles.arrow} />

      <View style={styles.plants}>
        <Ionicons name="leaf" size={22} color={colors.brandPrimary} />
        <Ionicons name="leaf" size={16} color={colors.gold} />
        <Ionicons name="leaf" size={20} color={colors.brandPrimary} />
      </View>

      <View style={styles.ground} />
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    height: 220,
    borderRadius: radius.xl,
    backgroundColor: colors.waveSageLight,
    overflow: "hidden",
    justifyContent: "flex-end",
  },
  skyline: {
    position: "absolute",
    left: 0,
    right: 0,
    bottom: 14,
    flexDirection: "row",
    alignItems: "flex-end",
    justifyContent: "space-around",
    opacity: 0.55,
  },
  building: {
    width: 30,
    backgroundColor: colors.waveSage,
    borderTopLeftRadius: 3,
    borderTopRightRadius: 3,
  },
  chart: {
    position: "absolute",
    left: "18%",
    bottom: 14,
    flexDirection: "row",
    alignItems: "flex-end",
    gap: 12,
  },
  bar: {
    width: 30,
    borderTopLeftRadius: 4,
    borderTopRightRadius: 4,
  },
  arrow: {
    position: "absolute",
    left: "14%",
    top: 0,
  },
  plants: {
    position: "absolute",
    left: 18,
    bottom: 14,
    flexDirection: "row",
    alignItems: "flex-end",
    gap: 2,
  },
  ground: {
    height: 14,
    backgroundColor: colors.waveSage,
  },
});
