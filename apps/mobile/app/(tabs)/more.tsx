import { useState } from "react";
import { Pressable, StyleSheet, Text, View } from "react-native";
import { useRouter } from "expo-router";
import { Ionicons } from "@expo/vector-icons";
import {
  AppHeader,
  Badge,
  Button,
  Card,
  ScreenContainer,
} from "@/components/ui";
import { useAuth } from "@/features/auth/AuthProvider";
import { colors, radius, spacing, typography } from "@/theme";

interface HubLinkItem {
  title: string;
  subtitle: string;
  route:
    | "/procurement"
    | "/inventory"
    | "/production"
    | "/stock-requests"
    | "/closing"
    | "/handover"
    | "/reports"
    | "/profile"
    | "/sync"
    | "/communication/messages"
    | "/communication/notifications"
    | "/communication/announcements"
    | "/sales-setup/products"
    | "/sales-setup/team";
  icon: keyof typeof Ionicons.glyphMap;
  /** Shown only when the module is not yet usable end-to-end. */
  badge?: string;
}

const HUB_LINKS: readonly HubLinkItem[] = [
  {
    title: "Messages",
    subtitle: "Team conversations",
    route: "/communication/messages",
    icon: "chatbubbles-outline",
  },
  {
    title: "Notifications",
    subtitle: "Updates and items that need your action",
    route: "/communication/notifications",
    icon: "notifications-outline",
  },
  {
    title: "Announcements",
    subtitle: "Company updates",
    route: "/communication/announcements",
    icon: "megaphone-outline",
  },
  {
    title: "Procurement",
    subtitle: "Purchase requests, approvals, orders and deliveries",
    route: "/procurement",
    icon: "cart-outline",
  },
  {
    title: "Inventory",
    subtitle: "Stock on hand, movements and value",
    route: "/inventory",
    icon: "cube-outline",
  },
  {
    title: "Production",
    subtitle: "Make batches, record losses and see production history",
    route: "/production",
    icon: "flask-outline",
  },
  {
    title: "Stock requests",
    subtitle: "Supplies asked for by sales operators, approvals and issues",
    route: "/stock-requests",
    icon: "clipboard-outline",
  },
  {
    title: "Daily closings",
    subtitle: "Review what each operator sold and counted",
    route: "/closing",
    icon: "calendar-outline",
  },
  {
    title: "Cash handovers",
    subtitle: "Confirm cash received and see who holds how much",
    route: "/handover",
    icon: "cash-outline",
  },
  {
    title: "Reports",
    subtitle: "Sales, products, production, stock and cash",
    route: "/reports",
    icon: "stats-chart-outline",
  },
  {
    title: "Sync & Offline",
    subtitle: "Changes saved on this phone and when they were sent",
    route: "/sync",
    icon: "cloud-upload-outline",
  },
  {
    title: "Profile & Settings",
    subtitle: "Your account and app settings",
    route: "/profile",
    icon: "settings-outline",
  },
];

const FOUNDER_SALES_LINKS: readonly HubLinkItem[] = [
  {
    title: "Products & prices",
    subtitle: "What is sold, each size and its price",
    route: "/sales-setup/products",
    icon: "storefront-outline",
  },
  {
    title: "Sales team",
    subtitle: "Invite and manage the sales operator",
    route: "/sales-setup/team",
    icon: "people-outline",
  },
];

const OPERATOR_LINKS: readonly HubLinkItem[] = [
  {
    title: "Notifications",
    subtitle: "Updates for you",
    route: "/communication/notifications",
    icon: "notifications-outline",
  },
  {
    title: "Daily closing",
    subtitle: "Count your cash and close the day",
    route: "/closing",
    icon: "calendar-outline",
  },
  {
    title: "Cash handover",
    subtitle: "Record cash you gave to a founder",
    route: "/handover",
    icon: "cash-outline",
  },
  {
    title: "My reports",
    subtitle: "Your sales and cash",
    route: "/reports",
    icon: "stats-chart-outline",
  },
  {
    title: "Sync status",
    subtitle: "Changes saved on this phone and when they were sent",
    route: "/sync",
    icon: "cloud-upload-outline",
  },
  {
    title: "Profile",
    subtitle: "Your account",
    route: "/profile",
    icon: "person-circle-outline",
  },
];

/** Links a role cannot use anyway. The server refuses them too; this only keeps the menu honest. */
const HIDDEN_FOR: Record<string, readonly HubLinkItem["route"][]> = {
  manager: ["/closing", "/handover"],
  staff: ["/closing", "/handover", "/reports"],
  accountant: ["/production", "/stock-requests", "/closing", "/handover", "/reports"],
};

export default function OperationsHubScreen() {
  const router = useRouter();
  const { signOut, activeMembership } = useAuth();
  const role = activeMembership?.role;
  const links: readonly HubLinkItem[] =
    role === "sales_operator"
      ? OPERATOR_LINKS
      : role === "partner"
        ? [...HUB_LINKS, ...FOUNDER_SALES_LINKS]
        : HUB_LINKS.filter((l) => !(HIDDEN_FOR[role ?? ""] ?? []).includes(l.route));
  const [signingOut, setSigningOut] = useState(false);

  return (
    <ScreenContainer>
      <AppHeader
        eyebrow="AKA LOZI"
        title="Operations"
        subtitle="Additional modules and account settings."
      />

      <View style={styles.list}>
        {links.map((item) => (
          <Pressable
            key={item.route}
            onPress={() => router.push(item.route)}
            accessibilityRole="button"
            style={({ pressed }) => [pressed && styles.pressed]}
          >
            <Card>
              <View style={styles.row}>
                <View style={styles.iconBox}>
                  <Ionicons
                    name={item.icon}
                    size={20}
                    color={colors.brandPrimary}
                  />
                </View>
                <View style={styles.textGroup}>
                  <Text style={styles.itemTitle}>{item.title}</Text>
                  <Text style={styles.itemSubtitle}>{item.subtitle}</Text>
                </View>
                {item.badge ? <Badge label={item.badge} tone="neutral" /> : null}
                <Ionicons
                  name="chevron-forward"
                  size={18}
                  color={colors.textMuted}
                />
              </View>
            </Card>
          </Pressable>
        ))}
      </View>

      <Button
        label={signingOut ? "Signing Out..." : "Sign Out"}
        onPress={() => {
          setSigningOut(true);
          void signOut();
        }}
        loading={signingOut}
        variant="outline"
      />
    </ScreenContainer>
  );
}

const styles = StyleSheet.create({
  list: {
    gap: spacing.md,
  },
  pressed: {
    opacity: 0.8,
  },
  row: {
    flexDirection: "row",
    alignItems: "center",
    gap: spacing.md,
  },
  iconBox: {
    width: 40,
    height: 40,
    borderRadius: radius.md,
    backgroundColor: colors.brandPrimarySoft,
    alignItems: "center",
    justifyContent: "center",
  },
  textGroup: {
    flex: 1,
    gap: 2,
  },
  itemTitle: {
    ...typography.h3,
    color: colors.textPrimary,
  },
  itemSubtitle: {
    ...typography.caption,
    color: colors.textSecondary,
  },
});
