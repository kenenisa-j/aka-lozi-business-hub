import { StyleSheet, useWindowDimensions, View } from "react-native";
import { colors } from "@/theme";

/**
 * Decorative layered "hills" for the splash background, drawn with oversized,
 * slightly rotated ellipses so no SVG dependency is needed. Purely visual:
 * hidden from accessibility and ignores touches.
 */
export function WaveBackdrop() {
  const { width, height } = useWindowDimensions();
  const waveWidth = width * 2.4;
  const waveHeight = height * 0.55;

  const wave = (
    left: number,
    top: number,
    rotate: string,
    backgroundColor: string,
    opacity: number,
  ) => ({
    width: waveWidth,
    height: waveHeight,
    borderRadius: waveWidth / 2,
    left,
    top,
    backgroundColor,
    opacity,
    transform: [{ rotate }],
  });

  return (
    <View
      pointerEvents="none"
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
      style={StyleSheet.absoluteFill}
    >
      <View
        style={[styles.wave, wave(-width * 0.2, height * 0.6, "-6deg", colors.waveSageLight, 0.9)]}
      />
      <View
        style={[styles.wave, wave(-width * 1.3, height * 0.66, "5deg", colors.waveSage, 0.55)]}
      />
      <View
        style={[styles.wave, wave(-width * 0.6, height * 0.74, "-3deg", colors.waveSageLight, 0.7)]}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  wave: {
    position: "absolute",
  },
});
