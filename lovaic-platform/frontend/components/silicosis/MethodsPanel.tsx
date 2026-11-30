"use client";
import { SilMeta } from "@/lib/api";

const STATUS_COLOR: Record<string, string> = {
  "AI live": "var(--green)",
  "In this demo": "var(--teal)",
  "Auto-flag": "#ff8a4c",
  Referral: "var(--blue)",
  "Clinical only": "var(--text-dim)",
  Research: "var(--amber)",
};

const PATHWAY: [string, string, string][] = [
  ["⛏️", "Worksite", "Camera AI flags dust & no-respirator → prevention"],
  ["🏕️", "Screening camp", "Exposure history + symptoms on a tablet"],
  ["🩻", "X-ray + AI", "Pre-read in ~1 s; prioritised worklist"],
  ["🧊", "HRCT / spirometry", "If equivocal or to grade impairment"],
  ["🧫", "TB test", "CBNAAT / TrueNat for every suspect"],
  ["🏥", "Pneumoconiosis Board", "ILO reading & certification"],
  ["💰", "Relief & rehab", "Policy relief, removal from exposure, follow-up"],
];

export default function MethodsPanel({ meta }: { meta: SilMeta | null }) {
  return (
    <div className="flex flex-col gap-6">
      <div className="card p-5">
        <div className="font-semibold mb-1">How silicosis is detected — no single test is enough</div>
        <div className="text-sm mb-4" style={{ color: "var(--text-dim)" }}>
          Diagnosis = <b>silica exposure history</b> + <b>compatible imaging</b> (X-ray / HRCT) + exclusion of look-alikes
          (especially TB). LOVAIC digitises every step and adds AI where it speeds things up.
        </div>
        <div className="flex gap-2 overflow-x-auto pb-2">
          {PATHWAY.map(([icon, t, d], i) => (
            <div key={t} className="flex items-center gap-2 shrink-0">
              <div className="p-3 rounded-xl w-[150px]" style={{ background: "var(--surface-2)", border: "1px solid var(--border-soft)" }}>
                <div className="text-xl">{icon}</div>
                <div className="text-sm font-semibold mt-1">{t}</div>
                <div className="text-[11px]" style={{ color: "var(--text-dim)" }}>
                  {d}
                </div>
              </div>
              {i < PATHWAY.length - 1 && <span style={{ color: "var(--text-faint)" }}>→</span>}
            </div>
          ))}
        </div>
      </div>

      <div className="grid md:grid-cols-2 xl:grid-cols-3 gap-4">
        {(meta?.methods ?? []).map((m) => {
          const c = STATUS_COLOR[m.status] ?? "var(--text-dim)";
          return (
            <div key={m.id} className="card card-hover p-4 flex flex-col gap-2">
              <div className="flex items-start justify-between gap-2">
                <div className="flex items-center gap-2">
                  <span className="text-2xl">{m.icon}</span>
                  <div className="font-semibold text-sm">{m.name}</div>
                </div>
                <span className="pill shrink-0" style={{ color: c, borderColor: c, background: `${c}18` }}>
                  {m.status}
                </span>
              </div>
              <div className="text-xs">
                <span style={{ color: "var(--text-faint)" }}>What it checks: </span>
                {m.what}
              </div>
              <div className="text-xs">
                <span style={{ color: "var(--text-faint)" }}>Role: </span>
                {m.role}
              </div>
              <div className="text-xs p-2 rounded-lg mt-auto" style={{ background: "var(--surface-2)", color: "var(--teal)" }}>
                LOVAIC: {m.lovaic}
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}
