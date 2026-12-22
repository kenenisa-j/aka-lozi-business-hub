import { BrandHeader } from "@/components/ui";
import { StockRequestDashboard } from "@/features/stock-requests/Dashboard";
import { s } from "@/features/stock-requests/StockUi";
import { useSafeBack } from "@/hooks/use-safe-back";
import { Text } from "react-native";

/** Page 1 of 8. */
export default function StockRequestsHome() {
  const goBack = useSafeBack("/(tabs)/more");
  return (
    <StockRequestDashboard
      header={
        <>
          <BrandHeader onBack={goBack} />
          <Text style={s.title} accessibilityRole="header">
            Stock requests
          </Text>
        </>
      }
    />
  );
}
