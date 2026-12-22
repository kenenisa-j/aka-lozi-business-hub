import { StyleSheet, Text, View } from "react-native";
import { BrandLogo } from "@/components/brand/BrandLogo";
import { colors, spacing } from "@/theme";

/** Splash lockup: the AKA LOZI logo with the "Manage. Grow. Prosper." tagline. */
export function BrandLockup({ logoWidth = 260 }: { logoWidth?: number }) {
  return (
    <View style={styles.container}>
      <BrandLogo width={logoWidth} />
      <Text style={styles.tagline} maxFontSizeMultiplier={1.5}>
        Manage. Grow. Prosper.
      </Text>
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    alignItems: "center",
  },
  tagline: {
    marginTop: spacing.xl,
    fontSize: 20,
    lineHeight: 28,
    fontStyle: "italic",
    color: colors.brandPrimary,
    textAlign: "center",
  },
});
