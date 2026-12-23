import { Image, StyleSheet } from "react-native";
import logoSource from "../../../assets/brand/aka-lozi-logo.png";

/**
 * AKA LOZI logo: the peanut mascot on the wooden sign (transparent background).
 * Cut from the supplied artwork, so replace `assets/brand/aka-lozi-logo.png` with the
 * official high-resolution export (same file name) and update ASPECT_RATIO if its
 * proportions differ. The native splash (app.json) uses it too. The earlier green
 * "Business Hub" lockup is kept as `aka-lozi-logo-business-hub-green.png`.
 */
const ASPECT_RATIO = 1010 / 528;

export function BrandLogo({ width = 180 }: { width?: number }) {
  return (
    <Image
      source={logoSource}
      style={[styles.logo, { width, height: width / ASPECT_RATIO }]}
      resizeMode="contain"
      accessibilityRole="image"
      accessibilityLabel="AKA LOZI"
    />
  );
}

const styles = StyleSheet.create({
  logo: {
    alignSelf: "center",
  },
});
