"use client";
import { useEffect, useState } from "react";
import { SilMeta, silMeta } from "@/lib/api";
import XrayScreening from "./XrayScreening";
import MethodsPanel from "./MethodsPanel";
import WorksitePanel from "./WorksitePanel";
import SilicosisDashboard from "./SilicosisDashboard";
import FieldTriage from "./field/FieldTriage";
import { API_BASE } from "@/lib/config";

type Tab = "field" | "xray" | "methods" | "site" | "state";
const TABS: [Tab, string][] = [
  ["field", "🏕️ Field camp triage (6 steps)"],
  ["xray", "🩻 X-ray AI screening"],
  ["methods", "🧭 All detection methods"],
  ["site", "⛏️ Worksite prevention"],
  ["state", "🛰️ State dashboard"],
];

export default function SilicosisShowcase() {
  const [tab, setTab] = useState<Tab>("field");
  const [meta, setMeta] = useState<SilMeta | null>(null);
  const [err, setErr] = useState(false);
  const [refresh, setRefresh] = useState(0);

  useEffect(() => {
    silMeta()
      .then(setMeta)
      .catch(() => setErr(true));
  }, []);

  return (
    <div className="flex flex-col gap-5">
      <div className="flex gap-2 flex-wrap">
        {TABS.map(([id, label]) => (
          <button
            key={id}
            onClick={() => {
              setTab(id);
              if (id === "state") setRefresh((r) => r + 1);
            }}
            className="pill"
            style={{
              cursor: "pointer",
              padding: "0.45rem 1rem",
              fontSize: "0.85rem",
              color: tab === id ? "#fff" : "var(--text-dim)",
              background: tab === id ? "#ff8a4c" : "transparent",
              borderColor: tab === id ? "#ff8a4c" : "var(--border)",
            }}
          >
            {label}
          </button>
        ))}
      </div>

      {err && (
        <div className="text-sm p-3 rounded-xl" style={{ background: "#ff5c7218", color: "var(--red)" }}>
          Backend unreachable.
        </div>
      )}

      {tab === "field" && (
        <>
          <FieldTriage />
          <div className="text-xs p-3 rounded-xl" style={{ background: "var(--surface-2)", color: "var(--text-dim)" }}>
            📴 <b>Offline camps:</b> the same workflow runs on a tablet with no network —{" "}
            <a href="/silicoscreen/field-app.html" target="_blank" rel="noreferrer" style={{ color: "#ff8a4c" }}>open the offline field app</a>{" "}
            (save it to the device). Under Camp dashboard → Settings set the sync server to{" "}
            <code>{API_BASE}/api/silicosis/field/sync</code> and its records flow into this registry.
          </div>
        </>
      )}
      {tab === "xray" && <XrayScreening meta={meta} />}
      {tab === "methods" && <MethodsPanel meta={meta} />}
      {tab === "site" && <WorksitePanel meta={meta} />}
      {tab === "state" && <SilicosisDashboard refreshKey={refresh} />}

      <details className="text-[11px]" style={{ color: "var(--text-faint)" }}>
        <summary style={{ cursor: "pointer" }}>About the models, sample images &amp; limitations</summary>
        <div className="mt-2 flex flex-col gap-1">
          <div>
            Models: BiomedCLIP (Microsoft, open licence) zero-shot pattern classifier; torchxrayvision DenseNet-121 (Cohen et al.) for
            findings and Grad-CAM. Neither was trained on certified silicosis films — this is a screening/triage demo. Production
            requires fine-tuning on Pneumoconiosis Board-certified, ILO-read X-rays and a clinical validation study.
          </div>
          <div>
            Sample images from Wikimedia Commons:{" "}
            {(meta?.samples ?? []).map((s, i) => (
              <span key={s.id}>
                {i > 0 && "; "}
                {s.title} — {s.credit}
              </span>
            ))}
            .
          </div>
        </div>
      </details>
    </div>
  );
}
