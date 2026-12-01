import LiveDetect from "@/components/LiveDetect";
import ModuleDashboard from "@/components/ModuleDashboard";
import { SectionTitle } from "@/components/ui";

const TEAL = "#23d0c5";

export default function TrafficPage() {
  return (
    <div className="flex flex-col gap-8">
      <SectionTitle
        eyebrow="Mobility · Traffic Police"
        title="AI Traffic Control"
        desc="Count vehicles, score congestion and recommend adaptive signal timing from junction feeds."
      />
      <LiveDetect
        mode="traffic"
        accent={TEAL}
        hint="Try a road / junction frame with cars, buses, bikes."
        samples={[
          { label: "Kolkata junction jam", url: "/traffic/kolkata-junction-jam.jpg" },
          { label: "Buses & taxis", url: "/traffic/kolkata-buses-taxis.jpg" },
          { label: "Delhi arterial road", url: "/traffic/delhi-mathura-road.jpg" },
          { label: "Autos at Pune square", url: "/traffic/pune-autos.jpg" },
        ]}
      />
      <div className="text-[11px] -mt-5" style={{ color: "var(--text-faint)" }}>
        Sample frames: Wikimedia Commons — Biswarup Ganguly (CC BY 3.0), Arne Hückelheim (CC BY-SA 3.0), Amityadav8 (public domain).
      </div>
      <div>
        <div className="font-semibold text-lg mb-4">Traffic analytics</div>
        <ModuleDashboard
          module="traffic"
          accent={TEAL}
          breakdownTitle="Vehicle mix"
          hotspotTitle="Congestion hotspots"
        />
      </div>
    </div>
  );
}
