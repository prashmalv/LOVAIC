"use client";
/* eslint-disable @next/next/no-img-element */
import { useRef, useState } from "react";
import { SilMeta, SilWorksite, silWorksite } from "@/lib/api";
import { SeverityPill } from "@/components/ui";

export default function WorksitePanel({ meta }: { meta: SilMeta | null }) {
  const [busy, setBusy] = useState(false);
  const [res, setRes] = useState<SilWorksite | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [active, setActive] = useState<string | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const samples = meta?.samples.filter((s) => s.kind === "site") ?? [];

  async function run(b: Blob) {
    setBusy(true);
    setErr(null);
    try {
      setRes(await silWorksite(b));
    } catch (e) {
      setErr(e instanceof Error ? e.message : "Analysis failed");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="grid xl:grid-cols-[340px_1fr] gap-6 items-start">
      <div className="flex flex-col gap-4">
        <div className="card p-4">
          <div className="font-semibold mb-1">Prevention: watch the dust, not just the lungs</div>
          <div className="text-xs mb-3" style={{ color: "var(--text-dim)" }}>
            Silicosis has no cure — stopping dust exposure is the only real treatment. LOVAIC runs on existing CCTV or a supervisor&apos;s
            phone at quarries, crushers and carving units.
          </div>
          <div className="flex flex-col gap-2">
            {samples.map((s) => (
              <button
                key={s.id}
                disabled={busy}
                onClick={async () => {
                  setActive(s.id);
                  run(await fetch(`/silicosis/${s.file}`).then((r) => r.blob()));
                }}
                className="flex gap-3 items-center rounded-lg overflow-hidden text-left"
                style={{ border: `2px solid ${active === s.id ? "var(--teal)" : "var(--border-soft)"}`, background: "var(--surface-2)", cursor: "pointer" }}
              >
                <img src={`/silicosis/${s.file}`} alt={s.title} className="w-28 h-16 object-cover" />
                <div className="text-xs">
                  <div className="font-semibold text-sm">{s.title}</div>
                  <div style={{ color: "var(--text-dim)" }}>{s.note}</div>
                </div>
              </button>
            ))}
            <button className="btn btn-ghost text-sm" disabled={busy} onClick={() => fileRef.current?.click()}>
              ⬆️ Upload a site photo / CCTV frame
            </button>
            <input
              ref={fileRef}
              type="file"
              accept="image/*"
              hidden
              onChange={(e) => {
                const f = e.target.files?.[0];
                if (f) {
                  setActive(null);
                  run(f);
                }
                e.target.value = "";
              }}
            />
          </div>
        </div>
        <div className="card p-4 text-xs flex flex-col gap-1.5" style={{ color: "var(--text-dim)" }}>
          <div className="font-semibold text-sm" style={{ color: "var(--text)" }}>
            What the camera checks
          </div>
          <div>🌫️ Dust plume / haze index (0–100) per frame</div>
          <div>👷 Each worker: respirator visible or not</div>
          <div>💧 Dry cutting → alert to switch to wet methods</div>
          <div>📈 Site-wise compliance trend for the Mines & Labour Dept</div>
        </div>
      </div>

      <div className="flex flex-col gap-4">
        {err && (
          <div className="text-sm p-3 rounded-xl" style={{ background: "#ff5c7218", color: "var(--red)" }}>
            {err}
          </div>
        )}
        {!res && (
          <div className="card p-6 text-sm" style={{ color: "var(--text-dim)" }}>
            {busy ? "Analysing site frame…" : "Pick a site photo — the annotated frame, dust index and respirator check appear here."}
          </div>
        )}
        {res && (
          <div className="flex flex-col gap-4" style={{ opacity: busy ? 0.5 : 1 }}>
            <div className="card p-3">
              <img src={res.annotated} alt="annotated worksite" className="w-full rounded-lg" />
            </div>
            <div className="grid grid-cols-3 gap-4">
              <div className="card p-4">
                <div className="text-xs" style={{ color: "var(--text-dim)" }}>
                  Dust index
                </div>
                <div className="text-3xl font-extrabold mt-1">{res.dust_index}</div>
                <div className="mt-2">
                  <SeverityPill severity={res.dust_level} />
                </div>
              </div>
              <div className="card p-4">
                <div className="text-xs" style={{ color: "var(--text-dim)" }}>
                  Workers in frame
                </div>
                <div className="text-3xl font-extrabold mt-1">{res.workers}</div>
                <div className="text-xs mt-2" style={{ color: res.without_respirator ? "var(--red)" : "var(--green)" }}>
                  {res.without_respirator} without respirator
                </div>
              </div>
              <div className="card p-4">
                <div className="text-xs" style={{ color: "var(--text-dim)" }}>
                  Respirator compliance
                </div>
                <div className="text-3xl font-extrabold mt-1">{res.compliance === null ? "—" : `${res.compliance}%`}</div>
                <div className="text-xs mt-2" style={{ color: "var(--text-faint)" }}>
                  {res.latency_ms} ms
                </div>
              </div>
            </div>
            <div className="card p-4 flex flex-col gap-2">
              {res.alerts.map((a) => (
                <div key={a} className="text-sm p-2.5 rounded-lg" style={{ background: "var(--surface-2)" }}>
                  🚨 {a}
                </div>
              ))}
              <div className="text-[11px]" style={{ color: "var(--text-faint)" }}>
                {res.engine}. Respirator check is a zero-shot demo; production uses a model fine-tuned on site footage.
              </div>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
