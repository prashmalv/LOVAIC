"use client";
/* eslint-disable @next/next/no-img-element */
import { useEffect, useRef, useState } from "react";
import { AgentIncident, AgentResult, agentEvidenceUrl, agentIncidents, agentInspect, agentReviewQueue } from "@/lib/api";
import { DetectMode } from "@/lib/config";
import { SeverityPill } from "@/components/ui";
import { useEngine } from "./useEngine";

const DEFAULT_SAMPLES: Record<string, { label: string; url: string }[]> = {
  ppe: [{ label: "Site workers", url: "/engine/workers-helmets.jpg" }, { label: "Crowd (no PPE)", url: "/samples/students-queue.jpg" }],
  garbage: [{ label: "Garbage heap", url: "/engine/garbage-delhi.jpg" }, { label: "Plastic in drain", url: "/engine/plastic-drain.jpg" }],
  traffic: [{ label: "Junction jam", url: "/traffic/kolkata-junction-jam.jpg" }, { label: "Buses & taxis", url: "/traffic/kolkata-buses-taxis.jpg" }],
  safety: [{ label: "Crowd / hall", url: "/samples/students-queue.jpg" }, { label: "Street", url: "/samples/bus-queue.jpg" }],
  queue: [{ label: "Store queue", url: "/samples/queue-store.jpg" }, { label: "Food counter", url: "/samples/food-queue.jpg" }],
  retail: [{ label: "Billing counter", url: "/samples/counter.jpg" }, { label: "Store queue", url: "/samples/queue-store.jpg" }],
  general: [{ label: "Kitchen", url: "/samples/kitchen.jpg" }, { label: "Street", url: "/samples/bus-queue.jpg" }],
};

export default function AgentPanel({
  mode,
  accent = "#8b83ff",
  samples,
}: {
  mode: DetectMode;
  accent?: string;
  samples?: { label: string; url: string }[];
}) {
  const [engine] = useEngine();
  const [res, setRes] = useState<AgentResult | null>(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const [explain, setExplain] = useState(false);
  const [incidents, setIncidents] = useState<AgentIncident[]>([]);
  const [queue, setQueue] = useState(0);
  const fileRef = useRef<HTMLInputElement>(null);
  const reqId = useRef(0);
  const list = samples?.length ? samples.slice(0, 4) : DEFAULT_SAMPLES[mode] ?? DEFAULT_SAMPLES.general;

  const refresh = () => {
    agentIncidents().then((x) => setIncidents(x.filter((i) => i.mode === mode).slice(0, 6))).catch(() => {});
    agentReviewQueue().then((q) => setQueue(q.total)).catch(() => {});
  };
  useEffect(refresh, [mode]);

  const run = async (blob: Blob, camera: string) => {
    const id = ++reqId.current;
    setBusy(true);
    setErr("");
    setRes(null);
    try {
      const r = await agentInspect(blob, mode, { explain, camera });
      if (id !== reqId.current) return;
      setRes(r);
      refresh();
    } catch {
      if (id === reqId.current) setErr("The agent could not run — is the backend running?");
    } finally {
      if (id === reqId.current) setBusy(false);
    }
  };

  return (
    <div className="flex flex-col gap-4">
      <div className="card p-5">
        <div className="flex items-start justify-between gap-3 flex-wrap">
          <div>
            <div className="font-semibold">🤖 LOVAIC Agent — perceive, verify, decide, act, learn</div>
            <div className="text-xs mt-0.5" style={{ color: "var(--text-dim)" }}>
              The detector&apos;s output is never acted on blindly: risky boxes get a second opinion, a second engine cross-checks the count,
              and only then is an incident opened for the right team. Disagreements become training data for LOVAIC&apos;s own model.
            </div>
          </div>
          <span className="pill" style={{ fontSize: 10, color: accent, borderColor: accent }}>
            Engine: {engine === "yolo" ? "Compatibility (YOLO26)" : "LOVAIC"} · on-prem
          </span>
        </div>
        <div className="flex gap-2 flex-wrap items-center mt-4">
          {list.map((s) => (
            <button key={s.url} className="pill" style={{ cursor: "pointer", fontSize: 12 }} disabled={busy}
              onClick={async () => run(await (await fetch(s.url)).blob(), s.label)}>
              {s.label}
            </button>
          ))}
          <button className="pill" style={{ cursor: "pointer", fontSize: 12 }} disabled={busy} onClick={() => fileRef.current?.click()}>📁 Upload frame</button>
          <input ref={fileRef} type="file" accept="image/*" hidden onChange={(e) => { const f = e.target.files?.[0]; if (f) run(f, f.name); }} />
          <label className="pill flex items-center gap-1.5" style={{ fontSize: 11, cursor: "pointer" }}>
            <input type="checkbox" checked={explain} onChange={(e) => setExplain(e.target.checked)} />
            🧠 Explain with LOVAIC SLM (slower)
          </label>
        </div>
        {busy && <div className="text-sm mt-3" style={{ color: accent }}>Agent working: perceive → verify → cross-check → decide → act…</div>}
        {err && <div className="text-sm mt-3" style={{ color: "var(--red)" }}>{err}</div>}
      </div>

      {res && (
        <div className="grid xl:grid-cols-[minmax(0,1fr)_400px] gap-4 items-start">
          <div className="card p-4">
            <img src={res.annotated_image} alt="agent evidence" className="w-full rounded-lg" />
            <div className="text-[11px] mt-2" style={{ color: "var(--text-faint)" }}>
              Coloured boxes = verified · grey dashed = rejected by the agent&apos;s second opinion · {(res.latency_ms / 1000).toFixed(1)} s end to end
            </div>
          </div>
          <div className="flex flex-col gap-4">
            <div className="card p-4">
              <div className="flex items-center justify-between mb-2">
                <div className="font-semibold text-sm">Agent trace</div>
                <span className="text-xs" style={{ color: "var(--text-dim)" }}>decision confidence <b>{res.confidence}%</b></span>
              </div>
              <ol className="flex flex-col gap-2">
                {res.trace.map((s, i) => (
                  <li key={i} className="flex gap-2.5 text-sm">
                    <span className="shrink-0 w-7 h-7 rounded-full grid place-items-center" style={{ background: "var(--surface-2)" }}>{s.icon}</span>
                    <div className="min-w-0">
                      <div className="text-[11px] font-bold uppercase tracking-wider" style={{ color: accent }}>
                        {s.step}{s.ms ? <span style={{ color: "var(--text-faint)" }}> · {s.ms} ms</span> : null}
                      </div>
                      <div className="text-xs" style={{ color: "var(--text-dim)" }}>{s.text}</div>
                    </div>
                  </li>
                ))}
              </ol>
            </div>
            {res.incident ? (
              <div className="card p-4" style={{ borderColor: "var(--red)" }}>
                <div className="flex items-center justify-between gap-2">
                  <div className="font-semibold text-sm">🚨 {res.incident.id}</div>
                  <SeverityPill severity={res.incident.severity} />
                </div>
                <div className="text-sm mt-1">{res.incident.headline}</div>
                <div className="text-xs mt-1" style={{ color: "var(--text-dim)" }}>
                  Routed to <b>{res.incident.department}</b> · SLA {res.incident.sla}
                </div>
                <ul className="text-xs mt-2 pl-4 flex flex-col gap-0.5" style={{ listStyle: "disc" }}>
                  {res.incident.actions.map((a) => <li key={a}>{a}</li>)}
                </ul>
              </div>
            ) : (
              <div className="card p-4 text-sm" style={{ color: "var(--text-dim)" }}>✅ No incident — routine observation logged.</div>
            )}
          </div>
        </div>
      )}

      <div className="card p-4">
        <div className="flex items-center justify-between flex-wrap gap-2 mb-2">
          <div className="font-semibold text-sm">Recent incidents opened by the agent</div>
          <span className="text-xs" style={{ color: "var(--text-dim)" }}>📚 {queue} frame(s) in the review queue → future training data</span>
        </div>
        {incidents.length === 0 ? (
          <div className="text-xs" style={{ color: "var(--text-faint)" }}>None yet for this module.</div>
        ) : (
          <div className="grid sm:grid-cols-2 xl:grid-cols-3 gap-3">
            {incidents.map((i) => (
              <div key={i.id} className="rounded-xl overflow-hidden" style={{ background: "var(--surface-2)", border: "1px solid var(--border-soft)" }}>
                <img src={agentEvidenceUrl(i.id)} alt="" className="w-full h-28 object-cover" style={{ background: "#000" }} />
                <div className="p-2.5 text-xs">
                  <div className="flex justify-between items-center"><b>{i.id}</b><SeverityPill severity={i.severity} /></div>
                  <div className="mt-1">{i.headline}</div>
                  <div style={{ color: "var(--text-faint)" }}>{i.department} · {new Date(i.ts).toLocaleString()}</div>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
