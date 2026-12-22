import { Image, StyleSheet } from "react-native";
import logoSource from "../../../assets/brand/aka-lozi-logo.png";

/**
 * AKA LOZI logo lockup (mark + "AKA LOZI" + "BUSINESS HUB").
 *
 * TEMPORARY ASSET: `assets/brand/aka-lozi-logo.png` was extracted from the
 * approved Section 1 design reference (612×422 px, transparent background) because
 * no official logo file exists in the repository. Replace it with the official
 * high-resolution export (same file name) when available and update
 * ASPECT_RATIO if its proportions differ. The native splash (app.json) uses it too.
 */
const ASPECT_RATIO = 612 / 422;

export function BrandLogo({ width = 180 }: { width?: number }) {
  return (
    <Image
      source={logoSource}
      style={[styles.logo, { width, height: width / ASPECT_RATIO }]}
      resizeMode="contain"
      accessibilityRole="image"
      accessibilityLabel="AKA LOZI Business Hub"
    />
  );
}

const styles = StyleSheet.create({
  logo: {
    alignSelf: "center",
  },
});
