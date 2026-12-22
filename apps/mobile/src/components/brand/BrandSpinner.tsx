import { useEffect, useState } from "react";
import { Animated, Easing, StyleSheet } from "react-native";
import { colors } from "@/theme";

/** Green/gold ring loader used on the splash screen. Decorative; label the parent. */
export function BrandSpinner({ size = 44 }: { size?: number }) {
  const [rotation] = useState(() => new Animated.Value(0));

  useEffect(() => {
    const loop = Animated.loop(
      Animated.timing(rotation, {
        toValue: 1,
        duration: 1000,
        easing: Easing.linear,
        useNativeDriver: true,
      }),
    );
    loop.start();
    return () => loop.stop();
  }, [rotation]);

  const rotate = rotation.interpolate({ inputRange: [0, 1], outputRange: ["0deg", "360deg"] });

  return (
    <Animated.View
      importantForAccessibility="no"
      accessibilityElementsHidden
      style={[
        styles.ring,
        { width: size, height: size, borderRadius: size / 2, transform: [{ rotate }] },
      ]}
    />
  );
}

const styles = StyleSheet.create({
  ring: {
    borderWidth: 4,
    borderTopColor: colors.gold,
    borderRightColor: colors.gold,
    borderBottomColor: colors.brandPrimary,
    borderLeftColor: colors.waveSage,
  },
});
