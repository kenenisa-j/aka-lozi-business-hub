import { Stack } from "expo-router";
import { colors } from "@/theme";

export default function ProcurementStackLayout() {
  return (
    <Stack
      screenOptions={{
        headerShown: false,
        contentStyle: { backgroundColor: colors.background },
        animation: "slide_from_right",
      }}
    >
      <Stack.Screen name="index" />
      <Stack.Screen name="request" />
      <Stack.Screen name="suppliers" />
      <Stack.Screen name="order/[purchaseOrderId]" />
      <Stack.Screen name="approvals" />
      <Stack.Screen name="approve/[purchaseOrderId]" />
      <Stack.Screen name="orders" />
      <Stack.Screen name="receive/[purchaseOrderId]" />
      <Stack.Screen name="history" />
    </Stack>
  );
}
