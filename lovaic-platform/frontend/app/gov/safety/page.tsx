import LiveDetect from "@/components/LiveDetect";
import GroundPanel from "@/components/engine/GroundPanel";
import { GROUND_SAMPLES as GS } from "@/components/engine/samples";
import ModuleDashboard from "@/components/ModuleDashboard";
import { SectionTitle } from "@/components/ui";

const TEAL = "#23d0c5";

export default function SafetyPage() {
  return (
    <div className="flex flex-col gap-8">
      <SectionTitle
        eyebrow="Police · Disaster Management"
        title="Safety & Security"
        desc="Crowd-density estimation and anomaly alerts across public feeds — surface stampede risk and restricted-zone breaches before they escalate."
      />
      <LiveDetect
        mode="safety"
        accent={TEAL}
        hint="Try a crowd frame — market, station, event or gathering."
        samples={[GS.crowd, GS.street, GS.store]}
      />
      <GroundPanel
        accent={TEAL}
        title="Search a scene for anything — bags, signs, vehicles"
        presets={[
          { label: "🎒 Bags & luggage", prompts: ["backpack", "handbag", "suitcase"] },
          { label: "🚌 Street objects", prompts: ["bus", "traffic sign", "bollard"] },
          { label: "🪣 Carried items", prompts: ["bucket", "backpack", "person"] },
        ]}
        samples={[GS.crowd, GS.street, GS.store]}
      />
      <div>
        <div className="font-semibold text-lg mb-4">Security analytics</div>
        <ModuleDashboard
          module="safety"
          accent={TEAL}
          breakdownTitle="Alert types"
          hotspotTitle="High-density zones"
        />
      </div>
    </div>
  );
}
