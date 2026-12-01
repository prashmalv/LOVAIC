import AgriShowcase from "@/components/agri/AgriShowcase";
import { SectionTitle } from "@/components/ui";

export default function AgriPage() {
  return (
    <div className="flex flex-col gap-6">
      <SectionTitle
        eyebrow="Agriculture · Citizen service"
        title="CropDoctor AI — Crop Disease & Pest Advisor"
        desc="A voice-first crop-health advisor for smallholder farmers — photo diagnosis, treatment advice and nearest help — plus a state early-warning dashboard built from every diagnosis. Piloted on Rajasthan crops (pearl millet, mustard, cluster bean, cumin)."
      />
      <AgriShowcase />
    </div>
  );
}
