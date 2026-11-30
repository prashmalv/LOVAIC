"use client";
/* eslint-disable @next/next/no-img-element */
import { useEffect, useRef, useState } from "react";
import { SilClinicalInput, SilMeta, SilResult, silXray } from "@/lib/api";
import { SeverityPill } from "@/components/ui";

const DEFAULT_FORM: SilClinicalInput = {
  district: "Jodhpur",
  occupation: "sandstone_mining",
  years: "14",
  mask: "sometimes",
  symptoms: ["cough", "breathless"],
  fev1_fvc: "",
  fvc_pct: "",
};

const RISK_COLOR: Record<string, string> = {
  low: "var(--green)",
  moderate: "var(--amber)",
  high: "#ff8a4c",
  very_high: "var(--red)",
};

function Bar({ label, value, color, right, strong }: { label: string; value: number; color: string; right?: string; strong?: boolean }) {
  return (
    <div>
      <div className="flex justify-between text-xs mb-1">
        <span style={{ color: strong ? "var(--text)" : "var(--text-dim)", fontWeight: strong ? 600 : 400 }}>{label}</span>
        <span style={{ color: "var(--text-dim)" }}>{right ?? `${Math.round(value * 100)}%`}</span>
      </div>
      <div className="h-2 rounded-full" style={{ background: "var(--surface-2)" }}>
        <div className="h-2 rounded-full" style={{ width: `${Math.max(2, value * 100)}%`, background: color }} />
      </div>
    </div>
  );
}

const field = "w-full rounded-lg px-2.5 py-1.5 text-sm";
const fieldStyle = { background: "var(--surface-2)", border: "1px solid var(--border)", color: "var(--text)" };

export default function XrayScreening({ meta, onResult }: { meta: SilMeta | null; onResult?: (r: SilResult) => void }) {
  const [form, setForm] = useState<SilClinicalInput>(DEFAULT_FORM);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [res, setRes] = useState<SilResult | null>(null);
  const [active, setActive] = useState<string | null>(null);
  const [lastBlob, setLastBlob] = useState<{ blob: Blob; sample?: string } | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const resultRef = useRef<HTMLDivElement>(null);

  const samples = meta?.samples.filter((s) => s.kind === "xray") ?? [];

  async function run(blob: Blob, sample?: string) {
    setBusy(true);
    setErr(null);
    setLastBlob({ blob, sample });
    try {
      const r = await silXray(blob, form, sample);
      setRes(r);
      if (r.status === "ok") onResult?.(r);
    } catch (e) {
      setErr(e instanceof Error ? e.message : "Analysis failed");
    } finally {
      setBusy(false);
    }
  }

  useEffect(() => {
    if (res && resultRef.current && window.innerWidth < 1280) resultRef.current.scrollIntoView({ behavior: "smooth" });
  }, [res]);

  async function pickSample(id: string, file: string) {
    setActive(id);
    const b = await fetch(`/silicosis/${file}`).then((r) => r.blob());
    run(b, id);
  }

  const toggleSym = (id: string) =>
    setForm((f) => ({ ...f, symptoms: f.symptoms.includes(id) ? f.symptoms.filter((s) => s !== id) : [...f.symptoms, id] }));

  return (
    <div className="grid xl:grid-cols-[380px_1fr] gap-6 items-start">
      {/* ---------- Left: input ---------- */}
      <div className="flex flex-col gap-4">
        <div className="card p-4">
          <div className="font-semibold mb-1">1 · Chest X-ray (PA view)</div>
          <div className="text-xs mb-3" style={{ color: "var(--text-dim)" }}>
            Tap a sample film or upload your own (JPG/PNG of a PA chest X-ray).
          </div>
          <div className="grid grid-cols-4 gap-2">
            {samples.map((s) => (
              <button
                key={s.id}
                onClick={() => pickSample(s.id, s.file)}
                disabled={busy}
                title={`${s.title} — ${s.note}`}
                className="rounded-lg overflow-hidden text-left"
                style={{
                  border: `2px solid ${active === s.id ? "var(--teal)" : "var(--border-soft)"}`,
                  background: "#000",
                  cursor: busy ? "wait" : "pointer",
                }}
              >
                <img src={`/silicosis/${s.file}`} alt={s.title} className="w-full h-16 object-cover" />
                <div className="text-[10px] leading-tight p-1" style={{ background: "var(--surface-2)", color: "var(--text-dim)" }}>
                  {s.title}
                </div>
              </button>
            ))}
            <button
              onClick={() => fileRef.current?.click()}
              disabled={busy}
              className="rounded-lg flex flex-col items-center justify-center text-xs gap-1"
              style={{ border: "2px dashed var(--border)", color: "var(--text-dim)", minHeight: 90, cursor: "pointer" }}
            >
              <span className="text-xl">⬆️</span>Upload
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

        <div className="card p-4 flex flex-col gap-3">
          <div className="font-semibold">2 · Worker details (exposure · symptoms · lung function)</div>
          <div className="grid grid-cols-2 gap-2 text-xs">
            <label className="flex flex-col gap-1" style={{ color: "var(--text-dim)" }}>
              District
              <select className={field} style={fieldStyle} value={form.district} onChange={(e) => setForm({ ...form, district: e.target.value })}>
                {(meta?.districts ?? ["Jodhpur"]).map((d) => (
                  <option key={d}>{d}</option>
                ))}
              </select>
            </label>
            <label className="flex flex-col gap-1" style={{ color: "var(--text-dim)" }}>
              Years in silica work
              <input className={field} style={fieldStyle} type="number" min={0} max={60} value={form.years} onChange={(e) => setForm({ ...form, years: e.target.value })} />
            </label>
            <label className="flex flex-col gap-1 col-span-2" style={{ color: "var(--text-dim)" }}>
              Occupation
              <select className={field} style={fieldStyle} value={form.occupation} onChange={(e) => setForm({ ...form, occupation: e.target.value })}>
                {(meta?.occupations ?? []).map((o) => (
                  <option key={o.id} value={o.id}>
                    {o.en} · {o.hi}
                  </option>
                ))}
              </select>
            </label>
            <label className="flex flex-col gap-1 col-span-2" style={{ color: "var(--text-dim)" }}>
              Respirator / mask use
              <div className="flex gap-1.5">
                {["never", "sometimes", "always"].map((m) => (
                  <button
                    key={m}
                    onClick={() => setForm({ ...form, mask: m })}
                    className="pill flex-1 justify-center"
                    style={{
                      cursor: "pointer",
                      color: form.mask === m ? "#fff" : "var(--text-dim)",
                      background: form.mask === m ? "var(--teal)" : "transparent",
                      borderColor: form.mask === m ? "var(--teal)" : "var(--border)",
                    }}
                  >
                    {m}
                  </button>
                ))}
              </div>
            </label>
          </div>
          <div className="text-xs" style={{ color: "var(--text-dim)" }}>
            Symptoms
            <div className="flex flex-wrap gap-1.5 mt-1">
              {(meta?.symptoms ?? []).map((s) => {
                const on = form.symptoms.includes(s.id);
                return (
                  <button
                    key={s.id}
                    onClick={() => toggleSym(s.id)}
                    className="pill"
                    style={{
                      cursor: "pointer",
                      color: on ? "#fff" : "var(--text-dim)",
                      background: on ? "#ff8a4c" : "transparent",
                      borderColor: on ? "#ff8a4c" : "var(--border)",
                    }}
                  >
                    {s.en}
                  </button>
                );
              })}
            </div>
          </div>
          <div className="grid grid-cols-2 gap-2 text-xs">
            <label className="flex flex-col gap-1" style={{ color: "var(--text-dim)" }}>
              FEV1/FVC (optional)
              <input className={field} style={fieldStyle} placeholder="e.g. 0.68" value={form.fev1_fvc} onChange={(e) => setForm({ ...form, fev1_fvc: e.target.value })} />
            </label>
            <label className="flex flex-col gap-1" style={{ color: "var(--text-dim)" }}>
              FVC % predicted (optional)
              <input className={field} style={fieldStyle} placeholder="e.g. 72" value={form.fvc_pct} onChange={(e) => setForm({ ...form, fvc_pct: e.target.value })} />
            </label>
          </div>
          {lastBlob && (
            <button className="btn btn-primary text-sm" disabled={busy} onClick={() => run(lastBlob.blob, lastBlob.sample)}>
              {busy ? "Analysing…" : "Re-run with these details"}
            </button>
          )}
        </div>
      </div>

      {/* ---------- Right: result ---------- */}
      <div ref={resultRef} className="flex flex-col gap-4">
        {err && (
          <div className="text-sm p-3 rounded-xl" style={{ background: "#ff5c7218", color: "var(--red)" }}>
            {err}
          </div>
        )}
        {busy && !res && (
          <div className="card p-6 text-sm" style={{ color: "var(--text-dim)" }}>
            Reading the film… (first run loads the X-ray models, ~10–20 s)
          </div>
        )}
        {!res && !busy && (
          <div className="card p-6 flex flex-col gap-2">
            <div className="font-semibold">AI pre-read appears here</div>
            <div className="text-sm" style={{ color: "var(--text-dim)" }}>
              Pick a sample film on the left. In about a second the AI returns the silicosis pattern, supporting findings, a heatmap
              of where it looked, an upper-vs-lower zone map, a combined risk score with the worker&apos;s exposure and symptoms, and
              the referral pathway (Pneumoconiosis Board, TB test, HRCT).
            </div>
          </div>
        )}
        {res?.status === "not_xray" && (
          <div className="card p-5 text-sm" style={{ color: "var(--amber)" }}>
            ⚠️ {res.message}
          </div>
        )}
        {res?.status === "ok" && (
          <div className="flex flex-col gap-4" style={{ opacity: busy ? 0.5 : 1 }}>
            {/* risk headline */}
            <div className="card p-5" style={{ borderLeft: `4px solid ${RISK_COLOR[res.risk.key]}` }}>
              <div className="flex items-start justify-between gap-4 flex-wrap">
                <div>
                  <div className="text-xs uppercase tracking-widest" style={{ color: "var(--text-faint)" }}>
                    Silicosis risk index
                  </div>
                  <div className="flex items-end gap-3 mt-1">
                    <div className="text-5xl font-extrabold leading-none" style={{ color: RISK_COLOR[res.risk.key] }}>
                      {res.risk.score}
                    </div>
                    <div className="pb-1">
                      <div className="font-bold">{res.risk.label} risk</div>
                      <div className="text-xs" style={{ color: "var(--text-dim)" }}>
                        जोखिम: {res.risk.hi}
                      </div>
                    </div>
                  </div>
                  <div className="text-sm mt-2">
                    <b>X-ray:</b> {res.band.label}{" "}
                    <span className="text-xs" style={{ color: "var(--text-dim)" }}>
                      ({res.band.hi})
                    </span>
                  </div>
                </div>
                <div className="flex flex-col items-end gap-2">
                  <SeverityPill severity={res.risk.severity} />
                  {res.tb_flag && (
                    <span className="pill" style={{ color: "var(--red)", borderColor: "var(--red)", background: "#ff5c7218" }}>
                      🧫 TB test advised
                    </span>
                  )}
                  <span className="text-xs" style={{ color: "var(--text-faint)" }}>
                    {res.latency_ms} ms
                  </span>
                </div>
              </div>
            </div>

            {/* images */}
            <div className="grid sm:grid-cols-2 gap-4">
              <div className="card p-3">
                <img src={res.input} alt="input X-ray" className="w-full rounded-lg" />
                <div className="text-xs mt-2" style={{ color: "var(--text-dim)" }}>
                  Input film (centre-cropped, as the model sees it)
                </div>
              </div>
              <div className="card p-3">
                <img src={res.heatmap} alt="AI attention heatmap" className="w-full rounded-lg" />
                <div className="text-xs mt-2" style={{ color: "var(--text-dim)" }}>
                  Where the AI looked for nodules / masses / fibrosis (Grad-CAM). Faint = little abnormality.
                </div>
              </div>
            </div>

            <div className="grid lg:grid-cols-2 gap-4">
              <div className="card p-4 flex flex-col gap-2.5">
                <div className="font-semibold text-sm">Pattern classification</div>
                {res.classes.map((c, i) => (
                  <Bar key={c.id} label={`${c.en} · ${c.hi}`} value={c.prob} strong={i === 0}
                    color={c.id.startsWith("silicosis") ? "#ff8a4c" : c.id === "tuberculosis" ? "var(--red)" : c.id === "normal" ? "var(--green)" : "var(--blue)"} />
                ))}
                <div className="text-[11px]" style={{ color: "var(--text-faint)" }}>
                  BiomedCLIP (Microsoft, trained on 15M PubMed image–text pairs), zero-shot.
                </div>
              </div>
              <div className="card p-4 flex flex-col gap-2.5">
                <div className="font-semibold text-sm">Supporting radiological findings</div>
                {res.findings.slice(0, 7).map((f) => (
                  <Bar key={f.key} label={`${f.flag ? "● " : ""}${f.name}`} value={f.prob} strong={f.flag}
                    color={f.flag ? "#ff8a4c" : "var(--text-faint)"} />
                ))}
                <div className="text-[11px]" style={{ color: "var(--text-faint)" }}>
                  DenseNet-121 trained on 8 public chest X-ray datasets; ● = above decision threshold.
                </div>
              </div>
            </div>

            <div className="grid lg:grid-cols-2 gap-4">
              <div className="card p-4">
                <div className="font-semibold text-sm mb-2">Zone map (patient&apos;s right on the left)</div>
                <div className="grid grid-cols-2 gap-1.5 max-w-[260px]">
                  {res.zones.map((z) => (
                    <div
                      key={z.zone + z.side}
                      className="rounded-md text-[11px] p-2 text-center"
                      style={{
                        background: `rgba(255,138,76,${Math.min(0.9, z.share * 1.8)})`,
                        border: "1px solid var(--border-soft)",
                        color: z.share > 0.3 ? "#fff" : "var(--text-dim)",
                      }}
                    >
                      {z.zone} {z.side[0]}
                      <div className="font-bold">{Math.round(z.share * 100)}%</div>
                    </div>
                  ))}
                </div>
                {res.silicosis_prob >= 0.35 && (
                  <div className="text-xs mt-2" style={{ color: "var(--text-dim)" }}>
                    {res.upper_zone_predominant
                      ? "Upper/mid-zone predominance — typical of silicosis."
                      : "No clear upper-zone predominance — radiologist to review distribution."}
                  </div>
                )}
              </div>
              <div className="card p-4 flex flex-col gap-2.5">
                <div className="font-semibold text-sm">How the risk index is built</div>
                {res.risk.parts.map((p) => (
                  <Bar key={p.name} label={`${p.name} (weight ${Math.round(p.weight * 100)}%)`} value={p.score}
                    color="var(--teal)" right={`${Math.round(p.score * 100)}/100`} />
                ))}
                <div className="text-xs" style={{ color: "var(--text-dim)" }}>
                  {res.clinical.occupation} · {res.clinical.years} yrs · mask {res.clinical.mask}
                  {res.clinical.spirometry ? ` · spirometry: ${res.clinical.spirometry.pattern}` : " · no spirometry entered"}
                </div>
              </div>
            </div>

            <div className="card p-4">
              <div className="font-semibold text-sm mb-2">Next steps (auto-routed)</div>
              <div className="flex flex-col gap-2">
                {res.actions.map((a) => (
                  <div key={a.t} className="flex gap-3 p-2.5 rounded-lg text-sm" style={{ background: "var(--surface-2)" }}>
                    <span className="text-lg">{a.icon}</span>
                    <div>
                      <div>{a.t}</div>
                      <div className="text-xs" style={{ color: "var(--text-dim)" }}>
                        {a.hi}
                      </div>
                    </div>
                  </div>
                ))}
              </div>
              <div className="text-xs mt-3" style={{ color: "var(--amber)" }}>
                ⚕️ {res.disclaimer}
              </div>
              <div className="text-[11px] mt-1" style={{ color: "var(--text-faint)" }}>
                {res.engine}
              </div>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
