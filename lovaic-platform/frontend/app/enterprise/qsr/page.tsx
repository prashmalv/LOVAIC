import YumCopilot from "@/components/YumCopilot";
import YumVision from "@/components/YumVision";
import GroundPanel from "@/components/engine/GroundPanel";
import { GROUND_SAMPLES as GS } from "@/components/engine/samples";
import { SectionTitle } from "@/components/ui";

const ACCENT = "#f2643b";

export default function QsrShowcasePage() {
  return (
    <div className="flex flex-col gap-10">
      <SectionTitle
        eyebrow="Industry Showcase · Quick-Service Restaurants · Cafés · Food Courts"
        title="QSR Chain — AI Empowerment Blueprint"
        desc="Two capability layers from the RLAI QSR solution blueprint: the LOVAIC™ in-restaurant computer-vision bundle, and an AI assistant that turns raw POS data into operator decisions. Everything below runs on the real vision engine and real POS files — nothing is mocked."
      />

      {/* CV bundle */}
      <section>
        <div className="flex items-center gap-2 mb-1">
          <span
            className="text-xs font-semibold tracking-widest uppercase"
            style={{ color: ACCENT }}
          >
            Pillar C · Computer Vision (LOVAIC™)
          </span>
        </div>
        <h3 className="text-xl font-bold mb-1">In-Restaurant Intelligence Layers</h3>
        <p className="text-sm mb-5" style={{ color: "var(--text-dim)" }}>
          Six vision layers that sit on top of cameras already in a QSR chain&apos;s dine-in stores — adding
          queue, dwell, hygiene, workforce and revenue-protection intelligence the kiosks alone can&apos;t
          capture. Pick a layer and analyze a frame or a live feed.
        </p>
        <YumVision />
        <div className="mt-5">
          <GroundPanel
            accent={ACCENT}
            title="Kitchen & counter audit — type what to check"
            presets={[
              { label: "🍳 Kitchen hygiene", prompts: ["chef hat", "hairnet", "gloves", "apron"] },
              { label: "🍗 Food handling", prompts: ["tray of food", "knife", "gloves"] },
              { label: "🧾 Counter", prompts: ["bottle", "shopping bag", "gloves"] },
            ]}
            samples={[GS.kitchen, GS.counter, GS.store]}
          />
        </div>
      </section>

      {/* POS AI insights */}
      <section>
        <div className="flex items-center gap-2 mb-1">
          <span
            className="text-xs font-semibold tracking-widest uppercase"
            style={{ color: ACCENT }}
          >
            Pillar D + H · AI Layer on POS Data
          </span>
        </div>
        <h3 className="text-xl font-bold mb-1">POS Intelligence &amp; LOVAIC Assistance</h3>
        <p className="text-sm mb-5" style={{ color: "var(--text-dim)" }}>
          The same store&apos;s point-of-sale and inward-supply data, turned into an operator-ready
          dashboard and a plain-language AI assistant. This is how AI layers on top of the numbers a QSR chain
          already collects — surfacing demand curves, margin leakage, waste risk and procurement
          opportunities without a data team.
        </p>
        <YumCopilot />
      </section>
    </div>
  );
}
