import { useLocalSearchParams } from "expo-router";
import { BrandHeader, EmptyState, ScreenContainer } from "@/components/ui";
import { ReportView } from "@/features/reports/ReportView";
import { SECTIONS, type Section } from "@/features/reports/present";
import { useSafeBack } from "@/hooks/use-safe-back";

/** One detailed report: sales, products, operators, production, inventory, finance or cash. */
export default function ReportSectionScreen() {
  const goBack = useSafeBack("/reports");
  const { section } = useLocalSearchParams<{ section: string }>();
  const known = (SECTIONS as readonly string[]).includes(String(section)) && section !== "dashboard";
  if (!known) {
    return (
      <ScreenContainer>
        <BrandHeader onBack={goBack} />
        <EmptyState icon="stats-chart-outline" title="Unknown report" description="Go back and choose a report from the list." />
      </ScreenContainer>
    );
  }
  return <ReportView section={section as Section} />;
}
