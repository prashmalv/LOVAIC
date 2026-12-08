"use client";
/* eslint-disable @next/next/no-img-element */
import { useEffect, useRef, useState } from "react";
import {
  FieldMeta,
  FieldRecord,
  FieldResult,
  FieldSpiro,
  fieldHear,
  fieldSave,
  fieldScore,
  silWorksite,
} from "@/lib/api";
import { AcousticResult, analyze, decodeFile, drawAudio, hearClips, recordMic, synth } from "./acoustic";
import { ACC, Check, Field, ResultBlock, Sel, TierPill } from "./ui";

export function blankRecord(): FieldRecord {
  return {
    id: "R" + Date.now(), wid: "", name: "", age: null, sex: "M", height: null, weight: null, phone: "",
    village: "", smoker: false, mmrc: 0, cough2w: false, fever: false, sweats: false, wtloss: false, hemo: false,
    chest: false, exposure: { site: "S1", job: "quarry", years: null, hours: 8, dry: false, mask: "sometimes" },
    spiro: { fev1: null, fvc: null, pef: null, blows: 3 }, acoustic: null, date: new Date().toISOString().slice(0, 10),
  };
}

const STEPS = ["Worker", "Symptoms", "Cough audio", "Spirometer", "Exposure", "Result"];

type Live = { result: FieldResult; spiro: FieldSpiro | null; predicted: { fev1: number; fvc: number } | null;
  history: { id: string; date: string; name: string; score: number; tier: string }[] };

export default function ScreeningWizard({ meta, onSaved }: { meta: FieldMeta; onSaved: () => void }) {
  const [rec, setRec] = useState<FieldRecord>(blankRecord);
  const [step, setStep] = useState(0);
  const [live, setLive] = useState<Live | null>(null);
  const [saveMsg, setSaveMsg] = useState("");

  // live score from the server engine (debounced)
  useEffect(() => {
    const t = setTimeout(() => {
      fieldScore(rec).then(setLive).catch(() => {});
    }, 250);
    return () => clearTimeout(t);
  }, [rec]);

  const set = (path: string, v: unknown) =>
    setRec((r) => {
      const n = structuredClone(r) as unknown as Record<string, unknown>;
      const ps = path.split(".");
      let o = n;
      for (let i = 0; i < ps.length - 1; i++) o = o[ps[i]] as Record<string, unknown>;
      o[ps[ps.length - 1]] = v;
      return n as unknown as FieldRecord;
    });

  const save = async () => {
    if (!rec.name.trim() || !rec.age) {
      setSaveMsg("Add at least name and age in step 1.");
      return;
    }
    const r = await fieldSave(rec);
    setSaveMsg(
      `Saved to the registry (risk ${r.result?.score}, ${r.result?.tier})${r.result?.refer ? " · flagged and sent to the ASHA worklist" : ""}.`
    );
    onSaved();
  };

  return (
    <div className="grid xl:grid-cols-[minmax(0,1fr)_340px] gap-5 items-start">
      <div className="card p-5">
        <div className="flex gap-1.5 flex-wrap mb-4">
          {STEPS.map((s, i) => (
            <button
              key={s}
              onClick={() => setStep(i)}
              className="pill"
              style={{
                cursor: "pointer", fontSize: 12,
                background: i === step ? ACC : "transparent", color: i === step ? "#fff" : "var(--text-dim)",
                borderColor: i === step ? ACC : "var(--border)",
              }}
            >
              {i + 1}. {s}
            </button>
          ))}
        </div>

        {step === 0 && (
          <div>
            <h3 className="font-bold text-lg mb-1">Worker registration</h3>
            <p className="text-xs mb-3" style={{ color: "var(--text-dim)" }}>
              Linked to the state registry by worker ID or mobile number.
            </p>
            <div className="grid sm:grid-cols-2 gap-x-4">
              <Field label="Full name" value={rec.name} onChange={(v) => set("name", v)} />
              <Field label="Worker / registry ID" value={rec.wid} onChange={(v) => set("wid", v)} placeholder="e.g. RJ-31040" />
              <Field label="Mobile" value={rec.phone} onChange={(v) => set("phone", v)} />
              <Field label="Village / town" value={rec.village} onChange={(v) => set("village", v)} />
              <Field label="Age (years)" type="number" value={rec.age} onChange={(v) => set("age", v)} />
              <Sel label="Sex" value={rec.sex} onChange={(v) => set("sex", v)} options={[["M", "Male"], ["F", "Female"]]} />
              <Field label="Height (cm)" type="number" value={rec.height} onChange={(v) => set("height", v)} />
              <Field label="Weight (kg)" type="number" value={rec.weight} onChange={(v) => set("weight", v)} />
            </div>
            <Check label="Smokes cigarettes / bidi" checked={rec.smoker} onChange={(v) => set("smoker", v)} />
            {live && live.history.length > 0 && (
              <div className="text-sm p-3 rounded-lg mt-2" style={{ borderLeft: `4px solid ${ACC}`, background: "var(--surface-2)" }}>
                <b>Registry match:</b> {live.history[live.history.length - 1].name} · {live.history.length} earlier screening(s). Last
                score <b>{live.history[live.history.length - 1].score}</b> ({live.history[live.history.length - 1].tier}) on{" "}
                {live.history[live.history.length - 1].date}. This visit joins the same worker&apos;s history.
              </div>
            )}
          </div>
        )}

        {step === 1 && (
          <div>
            <h3 className="font-bold text-lg mb-2">Symptoms</h3>
            <Sel label="Breathlessness (mMRC scale)" value={rec.mmrc} onChange={(v) => set("mmrc", Number(v))} options={meta.mmrc.map((m, i) => [i, m])} />
            <div className="font-semibold mt-2">TB symptom screen (NTEP)</div>
            <p className="text-xs mb-2" style={{ color: "var(--text-dim)" }}>
              Silicosis raises TB risk several-fold. Any one of these makes the worker presumptive TB.
            </p>
            <Check label="Cough for 2 weeks or more" checked={rec.cough2w} onChange={(v) => set("cough2w", v)} />
            <Check label="Fever" checked={rec.fever} onChange={(v) => set("fever", v)} />
            <Check label="Night sweats" checked={rec.sweats} onChange={(v) => set("sweats", v)} />
            <Check label="Weight loss" checked={rec.wtloss} onChange={(v) => set("wtloss", v)} />
            <Check label="Blood in sputum" checked={rec.hemo} onChange={(v) => set("hemo", v)} />
            <div className="font-semibold mt-2">Other</div>
            <Check label="Chest tightness / pain" checked={rec.chest} onChange={(v) => set("chest", v)} />
          </div>
        )}

        {step === 2 && <AcousticStep rec={rec} hear={meta.hear} onResult={(a) => set("acoustic", a)} />}

        {step === 3 && (
          <div>
            <h3 className="font-bold text-lg mb-1">Spirometry</h3>
            <p className="text-xs mb-3" style={{ color: "var(--text-dim)" }}>
              Best of 3 acceptable blows from any portable spirometer. Works alone, and combines with exposure data.
            </p>
            <div className="grid sm:grid-cols-2 gap-x-4">
              <Field label="FEV1 (litres)" type="number" step="0.01" value={rec.spiro.fev1} onChange={(v) => set("spiro.fev1", v)} />
              <Field label="FVC (litres)" type="number" step="0.01" value={rec.spiro.fvc} onChange={(v) => set("spiro.fvc", v)} />
              <Field label="PEF (L/min, optional)" type="number" value={rec.spiro.pef ?? null} onChange={(v) => set("spiro.pef", v)} />
              <Sel label="Acceptable blows" value={rec.spiro.blows} onChange={(v) => set("spiro.blows", Number(v))}
                options={[[3, "3 (good)"], [2, "2"], [1, "1 (repeat later)"]]} />
            </div>
            <SpiroCard live={live} rec={rec} eth={meta.eth_adj} />
          </div>
        )}

        {step === 4 && <ExposureStep rec={rec} meta={meta} set={set} />}

        {step === 5 && (
          <div>
            <h3 className="font-bold text-lg mb-2">Result &amp; registry flag</h3>
            {live && <ResultBlock R={live.result} />}
            <div className="flex gap-2 flex-wrap mt-4">
              <button className="btn btn-primary" onClick={save}>Save to registry &amp; send to ASHA</button>
              <button className="btn btn-ghost" onClick={() => { setRec(blankRecord()); setStep(0); setSaveMsg(""); }}>
                Start next worker
              </button>
            </div>
            {saveMsg && <div className="text-sm mt-2" style={{ color: ACC }}>{saveMsg}</div>}
          </div>
        )}

        <div className="flex justify-between mt-5 pt-3" style={{ borderTop: "1px solid var(--border-soft)" }}>
          <button className="btn btn-ghost text-sm" disabled={step === 0} onClick={() => setStep((s) => Math.max(0, s - 1))}>
            ← Back
          </button>
          {step < 5 && (
            <button className="btn btn-primary text-sm" onClick={() => setStep((s) => Math.min(5, s + 1))}>
              Next →
            </button>
          )}
        </div>
      </div>

      <div className="card p-5 xl:sticky xl:top-20">
        <div className="font-semibold mb-2">Live risk score</div>
        {live ? <ResultBlock R={live.result} compact /> : <div className="text-sm" style={{ color: "var(--text-faint)" }}>Scoring…</div>}
      </div>
    </div>
  );
}

function SpiroCard({ live, rec, eth }: { live: Live | null; rec: FieldRecord; eth: number }) {
  const sp = live?.spiro, p = live?.predicted;
  if (!sp)
    return (
      <p className="text-xs" style={{ color: "var(--text-dim)" }}>
        {p ? `Predicted for this worker: FEV1 ${p.fev1.toFixed(2)} L, FVC ${p.fvc.toFixed(2)} L.` : "Enter age, sex and height in step 1 to get predicted values."}{" "}
        Enter FEV1 and FVC to interpret.
      </p>
    );
  const row = (k: string, m: number | null, pr: number | undefined, pct: number | null) => (
    <tr>
      <td className="py-1">{k}</td>
      <td className="text-right">{m != null ? `${(+m).toFixed(2)} L` : "—"}</td>
      <td className="text-right">{pr ? `${pr.toFixed(2)} L` : "—"}</td>
      <td className="text-right">{pct ? `${Math.round(pct)}%` : "—"}</td>
    </tr>
  );
  const restrictive = sp.pattern.startsWith("Restrictive") || sp.pattern === "Mixed";
  return (
    <div className="mt-2">
      <table className="w-full text-sm">
        <thead>
          <tr style={{ color: "var(--text-dim)" }}>
            <th className="text-left font-normal"></th><th className="text-right font-normal">Measured</th>
            <th className="text-right font-normal">Predicted</th><th className="text-right font-normal">% pred</th>
          </tr>
        </thead>
        <tbody>
          {row("FEV1", rec.spiro.fev1, sp.pred?.fev1, sp.fev1_pct)}
          {row("FVC", rec.spiro.fvc, sp.pred?.fvc, sp.fvc_pct)}
          <tr><td className="py-1">FEV1/FVC</td><td className="text-right">{sp.ratio.toFixed(2)}</td><td className="text-right">≥ 0.70</td><td /></tr>
        </tbody>
      </table>
      <p className="text-sm mt-2">
        <b>Interpretation:</b> {sp.pattern}
        {restrictive && " — the typical silicosis pattern; flag for X-ray."}
      </p>
      <p className="text-xs" style={{ color: "var(--text-faint)" }}>
        Predicted values: Hankinson equations × {eth} ethnic adjustment. Swap in Indian reference equations before field use.
      </p>
    </div>
  );
}

function ExposureStep({ rec, meta, set }: { rec: FieldRecord; meta: FieldMeta; set: (p: string, v: unknown) => void }) {
  const [busy, setBusy] = useState(false);
  const [img, setImg] = useState<string | null>(null);
  const [err, setErr] = useState("");
  const site = meta.sites.find((s) => s.id === rec.exposure.site);
  const cam = rec.exposure.camera;
  const fileRef = useRef<HTMLInputElement>(null);

  const runCamera = async (blob: Blob, label: string) => {
    setBusy(true);
    setErr("");
    try {
      const r = await silWorksite(blob);
      setImg(r.annotated);
      set("exposure.camera", { dust: r.dust_index, ppe: r.compliance, source: label });
    } catch {
      setErr("LOVAIC worksite check failed — is the backend running?");
    } finally {
      setBusy(false);
    }
  };

  return (
    <div>
      <h3 className="font-bold text-lg mb-2">Exposure</h3>
      <div className="grid sm:grid-cols-2 gap-x-4">
        <Sel label="Work type" value={rec.exposure.job} onChange={(v) => set("exposure.job", v)} options={meta.jobs.map((j) => [j.id, j.name])} />
        <Field label="Years in dusty work" type="number" value={rec.exposure.years} onChange={(v) => set("exposure.years", v)} />
        <Field label="Hours per day" type="number" value={rec.exposure.hours} onChange={(v) => set("exposure.hours", v)} />
        <Sel label="Mask use" value={rec.exposure.mask} onChange={(v) => set("exposure.mask", v)}
          options={[["never", "Never"], ["sometimes", "Sometimes / cloth"], ["always", "Always, N95"]]} />
      </div>
      <Check label="Dry drilling or cutting (no water spray)" checked={rec.exposure.dry} onChange={(v) => set("exposure.dry", v)} />
      <Sel label="Worksite (LOVAIC CCTV analytics)" value={rec.exposure.site}
        onChange={(v) => { set("exposure.site", v); set("exposure.camera", null); setImg(null); }}
        options={meta.sites.map((s) => [s.id, s.name])} />

      <div className="rounded-xl p-4 mt-1" style={{ background: "var(--surface-2)", border: "1px solid var(--border-soft)" }}>
        <div className="flex items-center justify-between gap-2 flex-wrap">
          <div className="font-semibold text-sm">📹 LOVAIC camera check of this worksite</div>
          <div className="flex gap-1.5 flex-wrap">
            {[["/silicosis/site-quarry-dust.jpg", "Dry stone cutting"], ["/silicosis/site-crusher.jpg", "Crusher unit"]].map(([u, l]) => (
              <button key={u} className="pill" style={{ cursor: "pointer", fontSize: 11 }} disabled={busy}
                onClick={async () => runCamera(await (await fetch(u)).blob(), `camera frame · ${l}`)}>
                {l}
              </button>
            ))}
            <button className="pill" style={{ cursor: "pointer", fontSize: 11 }} disabled={busy} onClick={() => fileRef.current?.click()}>
              📁 Upload frame
            </button>
            <input ref={fileRef} type="file" accept="image/*" hidden
              onChange={(e) => { const f = e.target.files?.[0]; if (f) runCamera(f, `camera frame · ${f.name}`); }} />
          </div>
        </div>
        {busy && <div className="text-xs mt-2" style={{ color: ACC }}>Analysing dust plume and respirator use…</div>}
        {err && <div className="text-xs mt-2" style={{ color: "var(--red)" }}>{err}</div>}
        {cam ? (
          <div className="grid sm:grid-cols-[180px_1fr] gap-3 mt-3 items-center">
            {img && <img src={img} alt="LOVAIC worksite analysis" className="rounded-lg w-full" />}
            <div className="text-sm">
              <Bar label="Dust index" v={cam.dust} />
              <Bar label="Respirators seen" v={cam.ppe ?? 0} good text={cam.ppe == null ? "no workers in frame" : `${cam.ppe}%`} />
              <div className="text-xs mt-1" style={{ color: "var(--text-faint)" }}>Live LOVAIC analysis ({cam.source}) — used in the exposure score.</div>
            </div>
          </div>
        ) : site && site.dust != null ? (
          <div className="text-sm mt-3">
            <Bar label="Dust index" v={site.dust} />
            <Bar label="Mask / PPE seen" v={site.ppe ?? 0} good text={`${site.ppe}%`} />
            <div className="text-xs mt-1" style={{ color: "var(--text-faint)" }}>
              Sample camera feed, last 30 days. Run a camera check above to use a live frame instead.
            </div>
          </div>
        ) : (
          <div className="text-xs mt-2" style={{ color: "var(--text-dim)" }}>No camera data — exposure is scored from the questionnaire alone.</div>
        )}
      </div>
    </div>
  );
}

function Bar({ label, v, good, text }: { label: string; v: number; good?: boolean; text?: string }) {
  return (
    <div className="grid grid-cols-[120px_1fr_90px] gap-2 items-center my-1">
      <span style={{ color: "var(--text-dim)" }}>{label}</span>
      <div className="h-2 rounded" style={{ background: "var(--border)" }}>
        <div className="h-2 rounded" style={{ width: `${Math.min(100, v)}%`, background: good ? "var(--green)" : ACC }} />
      </div>
      <span className="text-right">{text ?? `${v}/100`}</span>
    </div>
  );
}

function AcousticStep({ rec, hear, onResult }: { rec: FieldRecord; hear: boolean; onResult: (a: FieldRecord["acoustic"]) => void }) {
  const [res, setRes] = useState<AcousticResult | null>(null);
  const [msg, setMsg] = useState("");
  const [recording, setRecording] = useState(false);
  const waveRef = useRef<HTMLCanvasElement>(null);
  const specRef = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    drawAudio(waveRef.current, specRef.current, res);
  }, [res]);

  const finish = async (raw: Float32Array, sr: number, label: string) => {
    const r = analyze(raw, sr);
    setRes(r);
    let idx = r.index, src = "On-device acoustic index v0";
    if (hear && r.events.length) {
      setMsg("Sending cough clips to the HeAR service…");
      const h = await fieldHear(hearClips(r)).catch(() => ({ error: "unreachable" }) as { error: string });
      if ("probability" in h && typeof h.probability === "number") {
        idx = h.probability;
        src = `HeAR embeddings (${h.n_clips}×${h.dim}) + classifier`;
      } else if ("n_clips" in h && h.n_clips) src = `HeAR embeddings received (${h.n_clips}×${h.dim}); classifier not trained yet — on-device index used`;
      else src = "HeAR service unreachable — on-device index used";
    }
    onResult(r.events.length && idx != null ? { index: idx, source: src, events: r.events.length, snr: Math.round(r.snr), label } : null);
    setMsg(
      !r.events.length
        ? r.snr < 10 ? "No cough detected: recording too quiet or too noisy. Move closer and retry." : "No cough-shaped sounds found. Ask for 3 clear coughs and retry."
        : `${r.events.length} cough(s) detected · signal-to-noise ${Math.round(r.snr)} dB${r.clip > 0.01 ? " · clipping detected, hold the phone further away" : ""} · ${label}`
    );
  };

  const record = async () => {
    if (!navigator.mediaDevices?.getUserMedia) {
      setMsg("Microphone not available here — upload a recording or use a sample.");
      return;
    }
    try {
      setRecording(true);
      const { data, sr } = await recordMic(8, (t) => setMsg(`Recording… ask for 3 coughs · ${t} s`));
      await finish(data, sr, "live microphone");
    } catch (e) {
      setMsg(`Microphone blocked (${(e as Error).name}). Upload a recording or use a sample.`);
    } finally {
      setRecording(false);
    }
  };

  return (
    <div>
      <h3 className="font-bold text-lg mb-1">Acoustic triage</h3>
      <p className="text-xs mb-3" style={{ color: "var(--text-dim)" }}>
        Ask the worker to cough 3 times, 1–2 seconds apart, about 30 cm from the phone. Takes 8 seconds. A risky cough sends the worker on to spirometry.
      </p>
      <div className="flex gap-2 flex-wrap items-center">
        <button className="btn btn-primary text-sm" disabled={recording} onClick={record}>● Record 8 s cough</button>
        <label className="pill" style={{ cursor: "pointer", fontSize: 12 }}>
          📁 Upload recording
          <input type="file" accept="audio/*" hidden onChange={async (e) => {
            const f = e.target.files?.[0];
            if (!f) return;
            try { const { data, sr } = await decodeFile(f); await finish(data, sr, `file: ${f.name}`); }
            catch (err) { setMsg(`Could not read that audio file (${(err as Error).message})`); }
          }} />
        </label>
        <button className="pill" style={{ cursor: "pointer", fontSize: 12 }} onClick={() => finish(synth(false), 16000, "synthetic dry cough sample")}>Sample: dry cough</button>
        <button className="pill" style={{ cursor: "pointer", fontSize: 12 }} onClick={() => finish(synth(true), 16000, "synthetic wet cough sample")}>Sample: wet cough</button>
      </div>
      <div className="text-sm mt-2 min-h-[20px]" style={{ color: ACC }}>{msg}</div>
      <div className="relative rounded-lg overflow-hidden mt-2" style={{ height: 110, background: "#0f0e0d" }}>
        <canvas ref={waveRef} className="absolute inset-0 w-full h-full" />
        <span className="absolute left-2 top-1 text-[11px] px-1.5 rounded" style={{ background: "#0009", color: "#ddd" }}>Waveform</span>
      </div>
      <div className="relative rounded-lg overflow-hidden mt-2" style={{ height: 140, background: "#0f0e0d" }}>
        <canvas ref={specRef} className="absolute inset-0 w-full h-full" />
        <span className="absolute left-2 top-1 text-[11px] px-1.5 rounded" style={{ background: "#0009", color: "#ddd" }}>Spectrogram 0–4 kHz · detected coughs boxed</span>
      </div>
      {rec.acoustic && (
        <div className="mt-3 text-sm">
          Acoustic abnormality index <b>{rec.acoustic.index.toFixed(2)}</b>{" "}
          <span className="text-xs" style={{ color: "var(--text-dim)" }}>(0 = normal, 1 = very abnormal) · {rec.acoustic.source}</span>
          {rec.acoustic.index >= 0.5 && <span className="ml-2"><TierPill tier="High" text="Risky cough → spirometry" /></span>}
        </div>
      )}
      {res && res.events.length > 0 && (
        <table className="w-full text-xs mt-2">
          <thead>
            <tr style={{ color: "var(--text-dim)" }}>
              <th className="text-left font-normal">Cough</th><th className="text-right font-normal">Duration</th>
              <th className="text-right font-normal">Tail energy</th><th className="text-right font-normal">&lt;1 kHz share</th>
              <th className="text-right font-normal">Centroid</th><th className="text-right font-normal">Index</th>
            </tr>
          </thead>
          <tbody>
            {res.events.map((e, i) => (
              <tr key={i}>
                <td>#{i + 1}</td><td className="text-right">{e.dur} ms</td><td className="text-right">{Math.round(e.tail * 100)}%</td>
                <td className="text-right">{Math.round(e.low * 100)}%</td><td className="text-right">{Math.round(e.centroid)} Hz</td>
                <td className="text-right">{res.eventIx[i].toFixed(2)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      <div className="text-xs mt-3 p-2.5 rounded-lg" style={{ background: "var(--surface-2)", color: "var(--text-dim)" }}>
        Engine: <b>{hear ? "Google HeAR embeddings + trained classifier (server)" : "on-device acoustic index v0"}</b>. Longer coughs, energy that lingers
        after the burst (wet/productive), dense low-frequency content and tonal wheeze raise the index. It is a screening aid; with
        LOVAIC_HEAR_URL set, each cough is sent as a 2-second 16 kHz clip to Google&apos;s Health Acoustic Representations model.
      </div>
    </div>
  );
}
