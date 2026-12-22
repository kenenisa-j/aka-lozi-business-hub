import { Tabs } from "expo-router";
import { Ionicons } from "@expo/vector-icons";
import type { ColorValue } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { useAuth } from "@/features/auth/AuthProvider";
import { colors, typography } from "@/theme";

const TAB_BAR_BASE_HEIGHT = 64;
const TAB_BAR_MIN_BOTTOM_PADDING = 10;

type TabIconName = keyof typeof Ionicons.glyphMap;

// Expo Router 58 types the tab tint as ColorValue, which also allows null and
// processed numeric colors. Ionicons accepts neither; our tints are strings.
function toIconColor(color: ColorValue) {
  return color === null || typeof color === "number" ? undefined : color;
}

function renderTabIcon(name: TabIconName) {
  return function TabIcon({
    color,
    size,
  }: {
    color: ColorValue;
    size: number;
  }) {
    return <Ionicons name={name} size={size} color={toIconColor(color)} />;
  };
}

export default function TabsLayout() {
  // A fixed height/paddingBottom overrides React Navigation's own safe-area
  // handling, so add the device's bottom inset (gesture bar / home indicator).
  const insets = useSafeAreaInsets();
  const bottomPadding = Math.max(insets.bottom, TAB_BAR_MIN_BOTTOM_PADDING);
  const { activeMembership } = useAuth();
  const operator = activeMembership?.role === "sales_operator";
  // A tab with href null is not shown and cannot be opened.
  const founderOnly = operator ? { href: null } : {};
  const operatorOnly = operator ? {} : { href: null };

  return (
    <Tabs
      screenOptions={{
        headerShown: false,
        tabBarActiveTintColor: colors.goldOnDark,
        tabBarInactiveTintColor: colors.textOnBrandSoft,
        tabBarStyle: {
          backgroundColor: colors.brandPrimary,
          borderTopWidth: 0,
          borderTopLeftRadius: 22,
          borderTopRightRadius: 22,
          height: TAB_BAR_BASE_HEIGHT - TAB_BAR_MIN_BOTTOM_PADDING + bottomPadding,
          paddingBottom: bottomPadding,
          paddingTop: 8,
          elevation: 8,
        },
        tabBarLabelStyle: {
          ...typography.caption,
          fontSize: 11,
          fontWeight: "600",
        },
      }}
    >
      <Tabs.Screen
        name="index"
        options={{
          title: "Home",
          tabBarIcon: renderTabIcon("home"),
        }}
      />
      <Tabs.Screen
        name="expenses"
        options={{
          ...founderOnly,
          title: "Expenses",
          tabBarIcon: renderTabIcon("receipt-outline"),
        }}
      />
      <Tabs.Screen
        name="approvals"
        options={{
          ...founderOnly,
          title: "Approvals",
          tabBarIcon: renderTabIcon("checkmark-circle-outline"),
        }}
      />
      <Tabs.Screen
        name="finance"
        options={{
          ...founderOnly,
          title: "Finance",
          tabBarIcon: renderTabIcon("stats-chart-outline"),
        }}
      />
      <Tabs.Screen
        name="sales"
        options={{
          ...operatorOnly,
          title: "Sales",
          tabBarIcon: renderTabIcon("cash-outline"),
        }}
      />
      <Tabs.Screen
        name="stock"
        options={{
          ...operatorOnly,
          title: "Stock",
          tabBarIcon: renderTabIcon("cube-outline"),
        }}
      />
      <Tabs.Screen
        name="requests"
        options={{
          ...operatorOnly,
          title: "Requests",
          tabBarIcon: renderTabIcon("clipboard-outline"),
        }}
      />
      <Tabs.Screen
        name="more"
        options={{
          title: "More",
          tabBarIcon: renderTabIcon("ellipsis-horizontal"),
        }}
      />
    </Tabs>
  );
}
