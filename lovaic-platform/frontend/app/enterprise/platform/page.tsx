import WhyLovaic from "@/components/WhyLovaic";
import EngineShowcase from "@/components/engine/EngineShowcase";
import { SectionTitle } from "@/components/ui";

export default function EnterprisePlatformPage() {
  return (
    <div className="flex flex-col gap-6">
      <SectionTitle
        eyebrow="The LOVAIC Engine · Detect · Segment · Ground · SLM"
        title="Why LOVAIC — beyond a bounding box"
        desc="Pixel-level accuracy, on-prem / sovereign deployment and privacy-first processing — the differentiators that matter when this runs across your real sites."
      />
      <EngineShowcase accent="#8b83ff" />
      <WhyLovaic accent="#8b83ff" compact />
    </div>
  );
}
