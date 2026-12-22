import { Stack } from "expo-router";
import { colors } from "@/theme";

export default function ApprovalsStackLayout() {
  return (
    <Stack
      screenOptions={{
        headerShown: false,
        contentStyle: { backgroundColor: colors.background },
        animation: "slide_from_right",
      }}
    >
      <Stack.Screen name="[expenseId]" />
      <Stack.Screen name="confirm" />
      <Stack.Screen name="reject" />
      <Stack.Screen name="history" />
    </Stack>
  );
}
