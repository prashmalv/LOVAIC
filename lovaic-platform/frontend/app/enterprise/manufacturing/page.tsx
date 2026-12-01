import LiveDetect from "@/components/LiveDetect";
import GroundPanel from "@/components/engine/GroundPanel";
import { GROUND_SAMPLES as GS } from "@/components/engine/samples";
import ModuleDashboard from "@/components/ModuleDashboard";
import { SectionTitle } from "@/components/ui";

const VIOLET = "#8b83ff";

export default function ManufacturingPage() {
  return (
    <div className="flex flex-col gap-8">
      <SectionTitle
        eyebrow="Industrial · EHS"
        title="Manufacturing Safety"
        desc="Detect people in restricted zones, monitor PPE compliance and flag line-side anomalies to keep the shop floor safe."
      />
      <LiveDetect
        mode="ppe"
        accent={VIOLET}
        hint="Try a shop-floor / site frame with workers — the engine checks head-protection (PPE) compliance."
        samples={[GS.helmets, GS.roadcrew, GS.quarry]}
      />
      <GroundPanel
        accent={VIOLET}
        title="Any PPE or hazard, on day one — just type it"
        presets={[
          { label: "🦺 PPE", prompts: ["person", "helmet", "safety vest"] },
          { label: "😷 Respiratory", prompts: ["person", "face mask", "dust cloud"] },
          { label: "🧤 Hands & tools", prompts: ["gloves", "tool bag", "ladder"] },
        ]}
        samples={[GS.helmets, GS.roadcrew, GS.quarry]}
      />
      <div>
        <div className="font-semibold text-lg mb-4">Shop-floor analytics</div>
        <ModuleDashboard module="safety" accent={VIOLET} breakdownTitle="Incident types" hotspotTitle="High-risk zones" />
      </div>
    </div>
  );
}
