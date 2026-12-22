import { Stack } from "expo-router";
import { colors } from "@/theme";

export default function FinanceStackLayout() {
  return (
    <Stack
      screenOptions={{
        headerShown: false,
        contentStyle: { backgroundColor: colors.background },
        animation: "slide_from_right",
      }}
    >
      <Stack.Screen name="accounts" />
      <Stack.Screen name="account/[accountId]" />
      <Stack.Screen name="founder-balances" />
      <Stack.Screen name="founder-transactions" />
      <Stack.Screen name="contributions" />
      <Stack.Screen name="transaction/[transactionId]" />
    </Stack>
  );
}
