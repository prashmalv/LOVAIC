"use client";
/* eslint-disable @next/next/no-img-element */
import { useCallback, useEffect, useRef, useState } from "react";
import {
  FieldDashboardData,
  FieldMeta,
  FieldRecord,
  SilResult,
  fieldAsha,
  fieldAshaPayload,
  fieldBoard,
  fieldDashboard,
  fieldDemo,
  fieldMeta,
  fieldRecords,
} from "@/lib/api";
import ScreeningWizard from "./ScreeningWizard";
import { ACC, Sel, TbPill, TIER_C, TierPill } from "./ui";

type Tab = "screen" | "registry" | "asha" | "board" | "well" | "dash";
const TABS: [Tab, string][] = [
  ["screen", "1–3 · Camp screening"],
  ["registry", "4 · Registry & flags"],
  ["asha", "5 · ASHA worklist"],
  ["board", "6 · Board X-ray confirmation"],
  ["well", "Wellness programme"],
  ["dash", "Camp dashboard"],
];

export default function FieldTriage() {
  const [tab, setTab] = useState<Tab>("screen");
  const [meta, setMeta] = useState<FieldMeta | null>(null);
  const [recs, setRecs] = useState<FieldRecord[]>([]);
  const [err, setErr] = useState(false);

  const reload = useCallback(() => {
    fieldRecords().then((r) => setRecs(r.records)).catch(() => setErr(true));
  }, []);

  useEffect(() => {
    fieldMeta().then(setMeta).catch(() => setErr(true));
    reload();
  }, [reload]);

  if (err)
    return <div className="text-sm p-3 rounded-xl" style={{ background: "#ff5c7218", color: "var(--red)" }}>Field-triage service unreachable.</div>;
  if (!meta) return <div className="text-sm" style={{ color: "var(--text-dim)" }}>Loading field-camp pipeline…</div>;

  return (
    <div className="flex flex-col gap-4">
      <Pipeline />
      <div className="flex gap-1.5 flex-wrap">
        {TABS.map(([id, l]) => (
          <button key={id} onClick={() => { setTab(id); reload(); }} className="pill"
            style={{ cursor: "pointer", padding: "0.4rem 0.9rem", fontSize: 12,
              color: tab === id ? "#fff" : "var(--text-dim)", background: tab === id ? "#c8371e" : "transparent",
              borderColor: tab === id ? "#c8371e" : "var(--border)" }}>
            {l}
          </button>
        ))}
      </div>
      {recs.some((r) => r.demo) && (
        <div className="text-xs" style={{ color: "var(--text-faint)" }}>
          Includes {recs.filter((r) => r.demo).length} sample worker records and 4 sample camera sites for the demo — clear them under Camp dashboard.
        </div>
      )}
      {tab === "screen" && <ScreeningWizard meta={meta} onSaved={reload} />}
      {tab === "registry" && <Registry recs={recs} />}
      {tab === "asha" && <Asha recs={recs} meta={meta} onChange={reload} />}
      {tab === "board" && <Board recs={recs} onChange={reload} />}
      {tab === "well" && <Wellness meta={meta} />}
      {tab === "dash" && <Dashboard onChange={reload} />}
    </div>
  );
}

function Pipeline() {
  const steps = [
    ["🎤", "Acoustic triage", "Cough → abnormality index"],
    ["🌬️", "Spirometry", "FEV1/FVC vs predicted"],
    ["📹", "Exposure", "Questionnaire + LOVAIC CCTV dust & PPE"],
    ["🗂️", "Registry", "High-risk flagged"],
    ["👩‍⚕️", "ASHA", "Bring worker to the Board"],
    ["🩻", "Board X-ray", "Radiologist + AI → silicosis / TB"],
  ];
  return (
    <div className="grid grid-cols-2 md:grid-cols-3 xl:grid-cols-6 gap-2">
      {steps.map(([i, t, d], k) => (
        <div key={t} className="rounded-xl p-3" style={{ background: "var(--surface-2)", border: "1px solid var(--border-soft)" }}>
          <div className="text-[10px] font-bold" style={{ color: ACC }}>STEP {k + 1}</div>
          <div className="font-semibold text-sm">{i} {t}</div>
          <div className="text-[11px]" style={{ color: "var(--text-dim)" }}>{d}</div>
        </div>
      ))}
    </div>
  );
}

const spiroText = (r: FieldRecord) => {
  const s = r.spiro;
  if (!s?.fev1 || !s?.fvc) return "—";
  const ratio = s.fev1 / s.fvc;
  return `FEV1/FVC ${ratio.toFixed(2)}`;
};

function Registry({ recs }: { recs: FieldRecord[] }) {
  const [q, setQ] = useState("");
  const rows = recs.filter((r) => `${r.name} ${r.wid} ${r.village}`.toLowerCase().includes(q.toLowerCase()));
  return (
    <div className="card p-5">
      <div className="font-semibold">Registry &amp; high-risk flags</div>
      <p className="text-xs mb-3" style={{ color: "var(--text-dim)" }}>
        Every screened worker, highest risk first. Flagged workers flow to the ASHA worklist and then to the Board facility for X-ray.
      </p>
      <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search name, ID, village"
        className="rounded-lg px-3 py-2 text-sm mb-3 w-full max-w-xs"
        style={{ background: "var(--surface-2)", border: "1px solid var(--border)", color: "var(--text)" }} />
      <div className="overflow-x-auto">
        <table className="w-full text-sm">
          <thead>
            <tr className="text-left text-xs" style={{ color: "var(--text-dim)" }}>
              <th className="py-2 font-normal">Worker</th><th className="font-normal">Village</th><th className="font-normal text-right">Exposure</th>
              <th className="font-normal">Spirometry</th><th className="font-normal text-right">Cough idx</th><th className="font-normal text-right">Score</th>
              <th className="font-normal">Flag</th><th className="font-normal">Status</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.id} style={{ borderTop: "1px solid var(--border-soft)" }}>
                <td className="py-2"><b>{r.name}</b><div className="text-xs" style={{ color: "var(--text-faint)" }}>{r.wid || "no ID"} · {r.age}{r.sex}{r.source === "field app" ? " · synced from field app" : ""}</div></td>
                <td>{r.village}</td>
                <td className="text-right">{r.exposure?.years ?? "—"} yrs</td>
                <td>{spiroText(r)}</td>
                <td className="text-right">{r.acoustic ? r.acoustic.index.toFixed(2) : "—"}</td>
                <td className="text-right font-bold">{r.result?.score}</td>
                <td><div className="flex gap-1 flex-wrap">{r.result && <TierPill tier={r.result.tier} text={r.result.tier} />}{r.result?.tb && <TbPill />}</div></td>
                <td className="text-xs">{r.board ? `Board: ILO ${r.board.ilo}` : r.asha?.status ?? "—"}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}

function Asha({ recs, meta, onChange }: { recs: FieldRecord[]; meta: FieldMeta; onChange: () => void }) {
  const rs = recs.filter((r) => r.result?.refer);
  const [payload, setPayload] = useState<string | null>(null);
  return (
    <div className="flex flex-col gap-3">
      <div className="flex items-center justify-between flex-wrap gap-2">
        <div>
          <div className="font-semibold">ASHA worklist</div>
          <div className="text-xs" style={{ color: "var(--text-dim)" }}>What the ASHA app receives: who to visit, why, and what to arrange. {rs.length} workers referred.</div>
        </div>
        <button className="btn btn-ghost text-sm" onClick={async () => setPayload(JSON.stringify(await fieldAshaPayload(), null, 2))}>
          Show ASHA app payload (JSON)
        </button>
      </div>
      {payload && (
        <div className="card p-4">
          <div className="flex justify-between items-center mb-2">
            <span className="text-xs" style={{ color: "var(--text-dim)" }}>Feed for the ASHA app / state registry · GET /api/silicosis/field/asha-payload</span>
            <button className="pill" style={{ cursor: "pointer", fontSize: 11 }} onClick={() => setPayload(null)}>Close</button>
          </div>
          <pre className="text-[11px] overflow-auto max-h-64 p-2 rounded" style={{ background: "var(--surface-2)" }}>{payload}</pre>
        </div>
      )}
      <div className="grid md:grid-cols-2 xl:grid-cols-3 gap-3">
        {rs.map((r) => (
          <div key={r.id} className="card p-4">
            <div className="flex justify-between gap-2"><b>{r.name}</b>{r.result && <TierPill tier={r.result.tier} text={String(r.result.score)} />}</div>
            <div className="text-xs" style={{ color: "var(--text-dim)" }}>{r.village} · {r.phone}</div>
            <p className="text-sm my-2">{r.result?.next_action}</p>
            {r.result && r.result.why.length > 0 && (
              <p className="text-xs" style={{ color: "var(--text-faint)" }}>Why: {r.result.why.slice(0, 3).join("; ")}</p>
            )}
            <Sel label="Status" value={r.asha?.status ?? "Pending"} options={meta.asha_status.map((s) => [s, s])}
              onChange={async (v) => { await fieldAsha(r.id, v); onChange(); }} />
          </div>
        ))}
        {rs.length === 0 && <div className="text-sm" style={{ color: "var(--text-dim)" }}>No referrals yet.</div>}
      </div>
    </div>
  );
}

const XRAY_SAMPLES = [
  ["/silicosis/silicosis-simple.jpg", "Simple silicosis"],
  ["/silicosis/silicosis-complicated.jpg", "Complicated (PMF)"],
  ["/silicosis/silicosis-nodular.jpg", "Nodular"],
  ["/silicosis/tb-cavity.jpg", "TB cavity"],
  ["/silicosis/normal-1.png", "Normal"],
];
const ILO = ["0/0", "0/1", "1/0", "1/1", "1/2", "2/1", "2/2", "2/3", "3/2", "3/3", "3/+"];

function Board({ recs, onChange }: { recs: FieldRecord[]; onChange: () => void }) {
  const rs = recs.filter((r) => r.result?.refer);
  const [sel, setSel] = useState<string>(rs[0]?.id ?? "");
  const r = rs.find((x) => x.id === sel) ?? rs[0];
  const [file, setFile] = useState<Blob | null>(null);
  const [preview, setPreview] = useState<string | null>(null);
  const [ilo, setIlo] = useState("0/0");
  const [lo, setLo] = useState("None");
  const [naat, setNaat] = useState("nd");
  const [tbx, setTbx] = useState(false);
  const [busy, setBusy] = useState(false);
  const [ai, setAi] = useState<SilResult | null>(null);
  const [msg, setMsg] = useState("");
  const fileRef = useRef<HTMLInputElement>(null);

  const pick = (id: string) => {
    setSel(id);
    const x = rs.find((y) => y.id === id);
    setIlo(x?.board?.ilo ?? "0/0"); setLo(x?.board?.lo ?? "None"); setNaat(x?.board?.naat ?? "nd"); setTbx(!!x?.board?.tbx);
    setFile(null); setPreview(null); setAi(null); setMsg("");
  };

  if (!r) return <div className="card p-5 text-sm">No referred workers yet — screen workers in steps 1–3 first.</div>;

  const confirm = async () => {
    setBusy(true);
    setMsg(file ? "Running LOVAIC X-ray AI as second reader…" : "");
    try {
      const out = await fieldBoard({ id: r.id, ilo, lo, naat, tbx, file });
      setAi(out.xray_ai);
      setMsg("");
      onChange();
    } catch {
      setMsg("Could not record the decision — is the backend running?");
    } finally {
      setBusy(false);
    }
  };

  const b = r.board;
  return (
    <div className="grid xl:grid-cols-[minmax(0,1fr)_380px] gap-5 items-start">
      <div className="card p-5">
        <div className="font-semibold text-lg mb-1">Final confirmation at the Board facility</div>
        <p className="text-xs mb-3" style={{ color: "var(--text-dim)" }}>
          The worker&apos;s full field data (steps 1–3) together with the chest X-ray. The radiologist&apos;s ILO grade is the decision of record;
          the LOVAIC X-ray AI reads the same film as a second reader and gives a certainty.
        </p>
        <Sel label="Referred worker" value={r.id} onChange={pick}
          options={rs.map((x) => [x.id, `${x.name} · score ${x.result?.score}${x.board ? " · done" : ""}`])} />

        <div className="font-semibold text-sm mt-1 mb-1">Field data (steps 1–3)</div>
        <CaseSummary r={r} />

        <div className="font-semibold text-sm mt-4 mb-1">Chest X-ray</div>
        <div className="flex gap-2 overflow-x-auto pb-1">
          {XRAY_SAMPLES.map(([u, l]) => (
            <button key={u} title={l} className="shrink-0 rounded-lg overflow-hidden"
              style={{ width: 88, border: `1px solid ${preview === u ? ACC : "var(--border)"}`, background: "var(--surface-2)", cursor: "pointer" }}
              onClick={async () => { setFile(await (await fetch(u)).blob()); setPreview(u); setAi(null); }}>
              <img src={u} alt={l} style={{ width: 88, height: 60, objectFit: "cover", display: "block" }} />
              <div className="text-[10px] py-0.5 truncate" style={{ color: "var(--text-dim)" }}>{l}</div>
            </button>
          ))}
          <button className="shrink-0 rounded-lg text-[11px]" style={{ width: 88, border: "1px dashed var(--border)", cursor: "pointer", color: "var(--text-dim)" }}
            onClick={() => fileRef.current?.click()}>📁 Upload X-ray</button>
          <input ref={fileRef} type="file" accept="image/*" hidden onChange={(e) => {
            const f = e.target.files?.[0]; if (f) { setFile(f); setPreview(URL.createObjectURL(f)); setAi(null); }
          }} />
        </div>

        <div className="grid sm:grid-cols-3 gap-x-3 mt-3">
          <Sel label="ILO profusion (radiologist)" value={ilo} onChange={setIlo} options={ILO.map((v) => [v, v])} />
          <Sel label="Large opacities" value={lo} onChange={setLo} options={["None", "A", "B", "C"].map((v) => [v, v])} />
          <Sel label="Sputum NAAT" value={naat} onChange={setNaat} options={[["nd", "Not done"], ["neg", "Negative"], ["pos", "MTB detected"]]} />
        </div>
        <label className="flex items-center gap-2 text-sm mb-3 cursor-pointer">
          <input type="checkbox" checked={tbx} onChange={(e) => setTbx(e.target.checked)} style={{ accentColor: ACC }} />
          X-ray features suggest TB (cavity, upper-lobe infiltrate)
        </label>
        <button className="btn btn-primary" disabled={busy} onClick={confirm}>
          {busy ? "Recording…" : file ? "Run X-ray AI & record Board decision" : "Record Board decision"}
        </button>
        {msg && <div className="text-sm mt-2" style={{ color: ACC }}>{msg}</div>}
      </div>

      <div className="flex flex-col gap-4">
        <div className="card p-5">
          <div className="font-semibold mb-2">Board decision</div>
          {b ? (
            <>
              <div className="text-sm p-3 rounded-lg" style={{ borderLeft: `4px solid ${b.dx.startsWith("No radiological") ? "var(--green)" : "var(--red)"}`, background: "var(--surface-2)" }}>
                {b.dx}
              </div>
              {b.certainty && <Certainty c={b.certainty} />}
              {b.ai_agreement && (
                <div className="text-xs mt-2" style={{ color: b.ai_agreement.includes("disagrees") ? "var(--amber)" : "var(--green)" }}>
                  ● {b.ai_agreement}
                </div>
              )}
              <div className="text-[11px] mt-2" style={{ color: "var(--text-faint)" }}>Recorded {b.date} · ASHA status set to “X-ray done”.</div>
            </>
          ) : (
            <div className="text-sm" style={{ color: "var(--text-dim)" }}>Enter the X-ray reading to get the decision.</div>
          )}
        </div>
        {(ai || preview) && (
          <div className="card p-5">
            <div className="font-semibold mb-2">LOVAIC X-ray AI · second reader</div>
            {ai ? (
              <>
                <div className="grid grid-cols-2 gap-2">
                  <img src={ai.input} alt="X-ray" className="rounded-lg w-full" />
                  <img src={ai.heatmap} alt="AI heatmap" className="rounded-lg w-full" />
                </div>
                <div className="text-sm mt-2"><b>{ai.band.label}</b></div>
                <div className="text-xs mt-1" style={{ color: "var(--text-dim)" }}>
                  {ai.classes.slice(0, 3).map((c) => `${c.en} ${Math.round(c.prob * 100)}%`).join(" · ")}
                </div>
                <div className="text-[11px] mt-2" style={{ color: "var(--text-faint)" }}>{ai.engine} · read with this worker&apos;s exposure, symptoms and spirometry.</div>
              </>
            ) : (
              preview && <img src={preview} alt="selected X-ray" className="rounded-lg w-full" />
            )}
          </div>
        )}
      </div>
    </div>
  );
}

function Certainty({ c }: { c: NonNullable<NonNullable<FieldRecord["board"]>["certainty"]> }) {
  const pct = Math.round(c.silicosis * 100);
  const col = pct >= 70 ? "var(--red)" : pct >= 40 ? "var(--amber)" : "var(--green)";
  return (
    <div className="mt-3">
      <div className="flex items-end justify-between">
        <span className="text-xs" style={{ color: "var(--text-dim)" }}>Silicosis certainty</span>
        <span className="text-3xl font-extrabold" style={{ color: col }}>{pct}%</span>
      </div>
      <div className="h-2 rounded mt-1" style={{ background: "var(--border)" }}>
        <div className="h-2 rounded" style={{ width: `${pct}%`, background: col }} />
      </div>
      <div className="text-[11px] mt-1.5" style={{ color: "var(--text-faint)" }}>
        {c.prior != null && c.xray_ai != null
          ? `Camp risk prior ${Math.round(c.prior * 100)}% × X-ray AI ${Math.round(c.xray_ai * 100)}%`
          : c.basis}
        {c.tb != null && ` · TB pattern on X-ray ${Math.round(c.tb * 100)}%`}. Demo calibration — to be fitted on Board-certified cases.
      </div>
    </div>
  );
}

function CaseSummary({ r }: { r: FieldRecord }) {
  const e = r.exposure;
  const rows: [string, React.ReactNode][] = [
    ["Risk", <span key="r" className="flex gap-1 items-center flex-wrap"><b>{r.result?.score}</b>{r.result && <TierPill tier={r.result.tier} />}{r.result?.tb && <TbPill />}</span>],
    ["Cough audio", r.acoustic ? `Index ${r.acoustic.index.toFixed(2)}` : "Not done"],
    ["Spirometry", spiroText(r)],
    ["Exposure", `${e?.years ?? "—"} yrs · ${e?.job}${e?.dry ? " · dry drilling" : ""} · mask ${e?.mask}`],
    ["Symptoms", `mMRC ${r.mmrc}${r.cough2w ? " · cough ≥2 wk" : ""}${r.wtloss ? " · weight loss" : ""}${r.sweats ? " · night sweats" : ""}`],
  ];
  return (
    <table className="w-full text-sm">
      <tbody>
        {rows.map(([k, v]) => (
          <tr key={k} style={{ borderTop: "1px solid var(--border-soft)" }}>
            <td className="py-1.5 pr-3 text-xs" style={{ color: "var(--text-dim)", width: 110 }}>{k}</td>
            <td className="py-1.5">{v}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

function Wellness({ meta }: { meta: FieldMeta }) {
  const [tier, setTier] = useState<"Low" | "Borderline" | "High">("Borderline");
  const [phase, setPhase] = useState<"ready" | "in" | "out">("ready");
  const [count, setCount] = useState(0);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);

  const stop = () => {
    if (timer.current) clearTimeout(timer.current);
    timer.current = null;
    setPhase("ready");
  };
  useEffect(() => stop, []);
  const start = () => {
    stop();
    let n = 0;
    const inhale = () => { setPhase("in"); timer.current = setTimeout(exhale, 2000); };
    const exhale = () => { setPhase("out"); timer.current = setTimeout(() => { n++; setCount(n); inhale(); }, 4000); };
    setCount(0);
    inhale();
  };

  return (
    <div className="grid xl:grid-cols-[minmax(0,1fr)_320px] gap-5 items-start">
      <div className="card p-5">
        <div className="font-semibold text-lg">Wellness programme</div>
        <p className="text-xs mb-3" style={{ color: "var(--text-dim)" }}>
          Generated from the worker&apos;s risk tier — recovery support for confirmed cases and prevention for borderline workers. English + Hindi, for the ASHA to read out.
        </p>
        <div className="flex gap-1.5 mb-4">
          {(["Low", "Borderline", "High"] as const).map((t) => (
            <button key={t} onClick={() => setTier(t)} className="pill"
              style={{ cursor: "pointer", color: tier === t ? "#fff" : "var(--text-dim)", background: tier === t ? TIER_C[t] : "transparent", borderColor: tier === t ? TIER_C[t] : "var(--border)" }}>
              {t} risk
            </button>
          ))}
        </div>
        <ol className="flex flex-col gap-3 pl-5" style={{ listStyle: "decimal" }}>
          {meta.wellness[tier].map(([t, en, hi]) => (
            <li key={t}>
              <b>{t}</b>
              {en && <div className="text-sm">{en}</div>}
              <div className="text-sm" style={{ color: "var(--text-dim)" }}>{hi}</div>
            </li>
          ))}
        </ol>
        <p className="text-xs mt-3" style={{ color: "var(--text-faint)" }}>General lung-health advice; the treating doctor&apos;s instructions come first.</p>
      </div>
      <div className="card p-5 text-center">
        <div className="font-semibold">Pursed-lip breathing</div>
        <p className="text-xs" style={{ color: "var(--text-dim)" }}>Breathe in through the nose for 2 counts, out through pursed lips for 4.</p>
        <div className="mx-auto my-5 rounded-full grid place-items-center font-bold"
          style={{ width: 170, height: 170, border: `2px solid ${ACC}`, background: `radial-gradient(circle, ${ACC} 0 40%, transparent 41%)`,
            transform: phase === "in" ? "scale(1.25)" : phase === "out" ? "scale(0.85)" : "none",
            transition: `transform ${phase === "in" ? 2 : 4}s ease-in-out`, color: "#fff" }}>
          {phase === "ready" ? "Ready" : phase === "in" ? "Breathe in" : "Out slowly…"}
        </div>
        <div className="flex gap-2 justify-center">
          <button className="btn btn-primary text-sm" onClick={start}>Start</button>
          <button className="btn btn-ghost text-sm" onClick={stop}>Stop</button>
        </div>
        <div className="text-xs mt-2" style={{ color: "var(--text-dim)" }}>{count > 0 && `${count} breath${count > 1 ? "s" : ""}`}</div>
      </div>
    </div>
  );
}

function Dashboard({ onChange }: { onChange: () => void }) {
  const [d, setD] = useState<FieldDashboardData | null>(null);
  const load = useCallback(() => { fieldDashboard().then(setD).catch(() => {}); }, []);
  useEffect(load, [load]);
  if (!d) return <div className="text-sm" style={{ color: "var(--text-dim)" }}>Loading…</div>;
  const n = d.screened;
  const kpis: [string | number, string][] = [
    [n, "screened at camp"], [d.tiers.High ?? 0, "high risk"], [d.tiers.Borderline ?? 0, "borderline → wellness"],
    [d.tb, "presumptive TB"], [d.referred, "referred for X-ray"], [d.confirmed, "silicosis confirmed at Board"],
  ];
  return (
    <div className="flex flex-col gap-4">
      <div className="text-xl font-bold">
        {n ? `Triage sent ${d.referred} of ${n} workers to X-ray — ${d.xray_saved_pct}% fewer Board visits` : "No workers screened yet"}
      </div>
      <div className="grid grid-cols-2 md:grid-cols-3 xl:grid-cols-6 gap-3">
        {kpis.map(([v, l]) => (
          <div key={l} className="card p-4"><div className="text-3xl font-extrabold">{v}</div><div className="text-xs" style={{ color: "var(--text-dim)" }}>{l}</div></div>
        ))}
      </div>
      <div className="grid lg:grid-cols-2 gap-4">
        <div className="card p-5">
          <div className="font-semibold mb-2">Risk distribution</div>
          {(["High", "Borderline", "Low"] as const).map((t) => (
            <div key={t} className="grid grid-cols-[90px_1fr_40px] gap-2 items-center text-sm my-1.5">
              <span>{t}</span>
              <div className="h-2.5 rounded" style={{ background: "var(--border)" }}>
                <div className="h-2.5 rounded" style={{ width: `${n ? (100 * (d.tiers[t] ?? 0)) / n : 0}%`, background: TIER_C[t] }} />
              </div>
              <span className="text-right">{d.tiers[t] ?? 0}</span>
            </div>
          ))}
          <div className="font-semibold mt-4 mb-2">ASHA follow-up</div>
          {Object.entries(d.asha).map(([k, v]) => (
            <div key={k} className="flex justify-between text-sm py-0.5"><span style={{ color: "var(--text-dim)" }}>{k}</span><b>{v}</b></div>
          ))}
        </div>
        <div className="card p-5">
          <div className="font-semibold mb-2">By worksite (LOVAIC camera data)</div>
          <table className="w-full text-sm">
            <thead><tr className="text-xs" style={{ color: "var(--text-dim)" }}>
              <th className="text-left font-normal py-1">Site</th><th className="text-right font-normal">Screened</th>
              <th className="text-right font-normal">Mean score</th><th className="text-right font-normal">Dust</th><th className="text-right font-normal">PPE</th></tr></thead>
            <tbody>
              {d.by_site.map((s) => (
                <tr key={s.site} style={{ borderTop: "1px solid var(--border-soft)" }}>
                  <td className="py-1.5">{s.site}</td><td className="text-right">{s.screened}</td>
                  <td className="text-right">{s.mean_score ?? "—"}</td><td className="text-right">{s.dust}</td><td className="text-right">{s.ppe}%</td>
                </tr>
              ))}
            </tbody>
          </table>
          <div className="flex gap-2 mt-4 flex-wrap">
            <button className="btn btn-ghost text-sm" onClick={async () => { await fieldDemo("clear"); load(); onChange(); }}>Clear sample records</button>
            <button className="btn btn-ghost text-sm" onClick={async () => { await fieldDemo("reseed"); load(); onChange(); }}>Reload sample records</button>
          </div>
          <div className="text-[11px] mt-3" style={{ color: "var(--text-faint)" }}>
            Offline camp tablets sync into this registry: POST /api/silicosis/field/sync (SilicoScreen field-app record format).
          </div>
        </div>
      </div>
    </div>
  );
}
