import SilicosisShowcase from "@/components/silicosis/SilicosisShowcase";
import { SectionTitle } from "@/components/ui";

export default function SilicosisPage() {
  return (
    <div className="flex flex-col gap-6">
      <SectionTitle
        eyebrow="Health · Mines & Labour · सिलिकोसिस"
        title="Silicosis Screening & Prevention"
        desc="AI pre-read of chest X-rays fused with exposure, symptoms and lung function, TB co-screening, worksite dust & respirator monitoring, and a state dashboard for stone-mining districts."
      />
      <SilicosisShowcase />
    </div>
  );
}
