"use client";
import { useState } from "react";
import { AgriDiagnosis } from "@/lib/api";
import FarmerApp from "./FarmerApp";
import AgriDashboard from "./AgriDashboard";

const PIPELINE = [
  ["📷", "Capture", "Guided one-tap leaf photo, compressed on the phone for 2G/3G."],
  ["🧠", "Vision AI", "Plant check → crop-specific disease/pest classifier → severity from leaf colour analysis."],
  ["🔊", "Voice advice", "Remedy spoken in English, Hindi or Marwari; voice questions answered by symptom."],
  ["📍", "Linkage", "Nearest KVK + input dealers that stock the remedy."],
  ["🔁", "Feedback", "Farmer 👍/👎 + KVK expert review → retraining set."],
  ["🛰️", "State view", "Every diagnosis feeds district outbreak early-warning."],
];

export default function AgriShowcase() {
  const [tab, setTab] = useState<"app" | "state">("app");
  const [last, setLast] = useState<AgriDiagnosis | null>(null);
  const [refresh, setRefresh] = useState(0);

  return (
    <div className="flex flex-col gap-5">
      <div className="flex gap-2 flex-wrap">
        {(
          [
            ["app", "📱 Farmer app"],
            ["state", "🛰️ State Agri Command"],
          ] as const
        ).map(([id, label]) => (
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
              background: tab === id ? "var(--teal)" : "transparent",
              borderColor: tab === id ? "var(--teal)" : "var(--border)",
            }}
          >
            {label}
          </button>
        ))}
      </div>

      {tab === "app" ? (
        <div className="grid xl:grid-cols-[400px_1fr] gap-8 items-start">
          <FarmerApp onDiagnosis={setLast} />
          <div className="flex flex-col gap-4">
            <div className="card p-5">
              <div className="font-semibold mb-3">How one photo becomes the right treatment</div>
              <div className="grid sm:grid-cols-2 gap-3">
                {PIPELINE.map(([icon, t, desc], i) => (
                  <div key={t} className="flex gap-3 p-3 rounded-xl" style={{ background: "var(--surface-2)" }}>
                    <div className="text-xl">{icon}</div>
                    <div>
                      <div className="text-sm font-semibold">
                        {i + 1}. {t}
                      </div>
                      <div className="text-xs" style={{ color: "var(--text-dim)" }}>
                        {desc}
                      </div>
                    </div>
                  </div>
                ))}
              </div>
            </div>

            <div className="card p-5">
              <div className="flex items-center justify-between mb-2">
                <div className="font-semibold">Model output (live)</div>
                {last && (
                  <span className="text-xs" style={{ color: "var(--text-faint)" }}>
                    {last.engine} · {last.latency_ms} ms
                  </span>
                )}
              </div>
              {!last ? (
                <div className="text-sm" style={{ color: "var(--text-dim)" }}>
                  Take or upload a leaf photo in the app — the top predictions, severity and routing appear here.
                </div>
              ) : (
                <div className="flex flex-col gap-3 text-sm">
                  <div className="flex gap-4 flex-wrap text-xs" style={{ color: "var(--text-dim)" }}>
                    <span>Crop: <b style={{ color: "var(--text)" }}>{last.crop.en}</b></span>
                    <span>Plant photo: <b style={{ color: "var(--text)" }}>{last.is_plant ? "yes" : "no — retake asked"}</b></span>
                    <span>Affected tissue: <b style={{ color: "var(--text)" }}>{last.severity.pct}%</b> ({last.severity.level})</span>
                  </div>
                  {last.top.map((t) => (
                    <div key={t.id}>
                      <div className="flex justify-between text-xs mb-1">
                        <span>
                          {t.en} · {t.hi}
                        </span>
                        <span style={{ color: "var(--text-dim)" }}>{(t.prob * 100).toFixed(1)}%</span>
                      </div>
                      <div className="h-2 rounded-full" style={{ background: "var(--surface-2)" }}>
                        <div className="h-2 rounded-full" style={{ width: `${t.prob * 100}%`, background: "var(--green)" }} />
                      </div>
                    </div>
                  ))}
                  {last.linkage && (
                    <div className="text-xs" style={{ color: "var(--text-dim)" }}>
                      Routed to: {last.linkage.kvk[0]?.name} ({last.linkage.kvk[0]?.km} km)
                    </div>
                  )}
                </div>
              )}
            </div>

            <div className="card p-5 text-sm flex flex-col gap-2">
              <div className="font-semibold">Try it on your phone</div>
              <div style={{ color: "var(--text-dim)" }}>
                The same app runs full-screen at <code style={{ color: "var(--teal)" }}>/fasal</code> — open it on a phone to use the real camera and microphone.
              </div>
              <a href="/fasal" target="_blank" className="btn btn-ghost text-sm self-start" rel="noreferrer">
                Open farmer app ↗
              </a>
            </div>
          </div>
        </div>
      ) : (
        <AgriDashboard refreshKey={refresh} />
      )}
    </div>
  );
}
