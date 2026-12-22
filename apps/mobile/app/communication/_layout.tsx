import { Stack } from "expo-router";
import { colors } from "@/theme";

/** Messages, announcements and notifications. */
export default function CommunicationLayout() {
  return (
    <Stack
      screenOptions={{
        headerShown: false,
        contentStyle: { backgroundColor: colors.background },
        animation: "slide_from_right",
      }}
    />
  );
}
