import { Stack } from "expo-router";
import { colors } from "@/theme";

/** Section 3 — Expenses stack (pages 9–14). The overview (page 8) is the Expenses tab. */
export default function ExpensesLayout() {
  return (
    <Stack
      screenOptions={{
        headerShown: false,
        contentStyle: { backgroundColor: colors.background },
        animation: "slide_from_right",
      }}
    >
      <Stack.Screen name="[expenseId]" />
      <Stack.Screen name="new" />
      <Stack.Screen name="category" options={{ animation: "slide_from_bottom" }} />
      <Stack.Screen name="receipt" options={{ animation: "slide_from_bottom" }} />
      <Stack.Screen name="review" />
      <Stack.Screen name="mine" />
      <Stack.Screen name="pay/[expenseId]" />
    </Stack>
  );
}
