import AgriShowcase from "@/components/agri/AgriShowcase";
import { SectionTitle } from "@/components/ui";

export default function AgriPage() {
  return (
    <div className="flex flex-col gap-6">
      <SectionTitle
        eyebrow="Agriculture · Rajasthan · फ़सल रक्षक"
        title="Fasal Rakshak — Crop Disease & Pest AI"
        desc="A voice-first crop-health advisor for smallholders (bajra, mustard, guar, cumin) — and a state early-warning dashboard built from every diagnosis."
      />
      <AgriShowcase />
    </div>
  );
}
