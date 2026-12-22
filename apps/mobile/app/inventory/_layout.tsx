import { Stack } from "expo-router";
import { colors } from "@/theme";

export default function InventoryStackLayout() {
  return (
    <Stack
      screenOptions={{
        headerShown: false,
        contentStyle: { backgroundColor: colors.background },
        animation: "slide_from_right",
      }}
    >
      <Stack.Screen name="index" />
      <Stack.Screen name="items" />
      <Stack.Screen name="item/[itemId]" />
      <Stack.Screen name="stock/[itemId]" />
      <Stack.Screen name="movements" />
      <Stack.Screen name="alerts" />
      <Stack.Screen name="reports" />
    </Stack>
  );
}
