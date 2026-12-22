import { StyleSheet, Text, View } from "react-native";
import { Ionicons } from "@expo/vector-icons";
import { Badge } from "@/components/ui/Badge";
import { Card } from "@/components/ui/Card";
import { EmptyState } from "@/components/ui/EmptyState";
import { colors, spacing, typography } from "@/theme";

interface ModulePlaceholderProps {
  icon: keyof typeof Ionicons.glyphMap;
  moduleTitle: string;
  summary: string;
  phaseLabel: string;
  plannedCapabilities: readonly string[];
  backendContractNote: string;
}

export function ModulePlaceholder({
  icon,
  moduleTitle,
  summary,
  phaseLabel,
  plannedCapabilities,
  backendContractNote,
}: ModulePlaceholderProps) {
  return (
    <View style={styles.container}>
      <Card>
        <View style={styles.headerRow}>
          <View style={styles.iconBox}>
            <Ionicons name={icon} size={22} color={colors.brandPrimary} />
          </View>
          <Badge label={phaseLabel} tone="accent" />
        </View>
        <Text style={styles.title}>{moduleTitle}</Text>
        <Text style={styles.summary}>{summary}</Text>
      </Card>

      <Card variant="outlined">
        <Text style={styles.sectionTitle}>Planned Mobile Capabilities</Text>
        <View style={styles.list}>
          {plannedCapabilities.map((item) => (
            <View key={item} style={styles.listRow}>
              <Ionicons
                name="checkmark-circle-outline"
                size={18}
                color={colors.brandPrimary}
              />
              <Text style={styles.listText}>{item}</Text>
            </View>
          ))}
        </View>
      </Card>

      <EmptyState
        icon="cloud-outline"
        title="No Live Data Loaded Yet"
        description={backendContractNote}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    gap: spacing.lg,
  },
  headerRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
  },
  iconBox: {
    width: 44,
    height: 44,
    borderRadius: 12,
    backgroundColor: colors.brandPrimarySoft,
    alignItems: "center",
    justifyContent: "center",
  },
  title: {
    ...typography.h2,
    color: colors.textPrimary,
  },
  summary: {
    ...typography.body,
    color: colors.textSecondary,
  },
  sectionTitle: {
    ...typography.h3,
    color: colors.textPrimary,
  },
  list: {
    gap: spacing.sm,
  },
  listRow: {
    flexDirection: "row",
    alignItems: "flex-start",
    gap: spacing.sm,
  },
  listText: {
    ...typography.body,
    color: colors.textSecondary,
    flex: 1,
  },
});
