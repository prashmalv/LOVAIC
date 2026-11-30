"use client";
/* eslint-disable @next/next/no-img-element */
import { useEffect, useState } from "react";
import { SilDashboard, silDashboard, silImageUrl } from "@/lib/api";
import { BarList, TrendArea } from "@/components/charts";
import { KpiCard, SeverityPill } from "@/components/ui";

const LAT = [23.0, 30.3];
const LON = [69.4, 78.4];

export default function SilicosisDashboard({ refreshKey = 0 }: { refreshKey?: number }) {
  const [d, setD] = useState<SilDashboard | null>(null);
  const [err, setErr] = useState(false);
  const [hover, setHover] = useState<string | null>(null);

  useEffect(() => {
    silDashboard()
      .then(setD)
      .catch(() => setErr(true));
  }, [refreshKey]);

  if (err)
    return (
      <div className="text-sm p-3 rounded-xl" style={{ background: "#ff5c7218", color: "var(--red)" }}>
        Backend unreachable.
      </div>
    );
  if (!d) return <div className="text-sm" style={{ color: "var(--text-dim)" }}>Loading state silicosis intelligence…</div>;

  const max = Math.max(...d.districts.map((x) => x.suspected), 1);
  const W = 420;
  const H = 400;
  const px = (lon: number) => ((lon - LON[0]) / (LON[1] - LON[0])) * W;
  const py = (lat: number) => H - ((lat - LAT[0]) / (LAT[1] - LAT[0])) * H;
  const hov = d.districts.find((x) => x.district === hover);

  return (
    <div className="flex flex-col gap-6">
      <div className="grid grid-cols-2 md:grid-cols-4 gap-4">
        {d.kpis.map((k) => (
          <KpiCard key={k.label} kpi={k} accent="#ff8a4c" />
        ))}
      </div>

      <div className="grid lg:grid-cols-5 gap-6">
        <div className="card p-5 lg:col-span-2">
          <div className="flex items-center justify-between mb-2">
            <div className="font-semibold">Mining-district hotspot map</div>
            <span className="text-xs" style={{ color: "var(--text-faint)" }}>
              bubble = suspected cases
            </span>
          </div>
          <div className="relative">
            <svg viewBox={`0 0 ${W} ${H}`} width="100%" style={{ display: "block" }}>
              {d.districts.map((x) => {
                const r = 6 + 22 * Math.sqrt(x.suspected / max);
                const c = x.hotspot ? "var(--red)" : "#ff8a4c";
                return (
                  <g key={x.district} onMouseEnter={() => setHover(x.district)} onMouseLeave={() => setHover(null)} style={{ cursor: "pointer" }}>
                    {x.hotspot && (
                      <circle cx={px(x.lon)} cy={py(x.lat)} r={r + 6} fill="none" stroke={c} strokeOpacity={0.5}>
                        <animate attributeName="r" values={`${r};${r + 10};${r}`} dur="2s" repeatCount="indefinite" />
                      </circle>
                    )}
                    <circle cx={px(x.lon)} cy={py(x.lat)} r={r} fill={c} fillOpacity={0.25} stroke={c} />
                    <text x={px(x.lon)} y={py(x.lat) + r + 11} textAnchor="middle" fontSize="10" fill="var(--text-dim)">
                      {x.district}
                    </text>
                  </g>
                );
              })}
            </svg>
            {hov && (
              <div className="absolute top-2 right-2 card p-3 text-xs" style={{ minWidth: 190 }}>
                <div className="font-bold text-sm">
                  {hov.district} · {hov.hi}
                </div>
                <div style={{ color: "var(--text-dim)" }}>{hov.screened.toLocaleString()} screened · {hov.rate}% flagged</div>
                <div style={{ color: "var(--text-dim)" }}>{hov.board} sent to board · {hov.tb} silico-TB</div>
                <div style={{ color: "var(--text-dim)" }}>Respirator use {hov.mask_compliance}% · dust {hov.dust}/100</div>
              </div>
            )}
          </div>
        </div>

        <div className="card p-5 lg:col-span-3 flex flex-col gap-4">
          <div>
            <div className="font-semibold mb-2">Care pathway · last 30 days</div>
            <BarList data={d.funnel} color="#ff8a4c" />
          </div>
          <div>
            <div className="font-semibold mb-2">Highest suspected-rate districts (%)</div>
            <BarList data={d.by_rate} color="#ff6584" />
          </div>
        </div>
      </div>

      <div className="grid lg:grid-cols-2 gap-6">
        <div className="card p-5">
          <div className="font-semibold mb-2">Workers screened per day · statewide</div>
          <TrendArea series={d.trend} color="#ff8a4c" />
        </div>
        <div className="card p-5">
          <div className="font-semibold mb-3">⛏️ Worksite surveillance — camera AI</div>
          <div className="flex flex-col gap-2">
            {d.sites.map((s) => (
              <div key={s.name + s.district} className="flex items-center justify-between gap-3 p-2.5 rounded-lg text-sm" style={{ background: "var(--surface-2)" }}>
                <div>
                  <div className="font-semibold">{s.name}</div>
                  <div className="text-xs" style={{ color: "var(--text-dim)" }}>
                    {s.district} · {s.workers} workers · dust {s.dust}/100 · respirators {s.compliance}%
                  </div>
                </div>
                <SeverityPill severity={s.alert ? (s.dust >= 80 ? "critical" : "high") : "low"} />
              </div>
            ))}
          </div>
        </div>
      </div>

      <div className="card p-5">
        <div className="flex items-center justify-between mb-3">
          <div className="font-semibold">Live screenings from this demo</div>
          <span className="text-xs" style={{ color: "var(--text-faint)" }}>
            {d.real_screenings} real
          </span>
        </div>
        {d.recent.length === 0 ? (
          <div className="text-sm" style={{ color: "var(--text-dim)" }}>
            No screenings yet — run an X-ray in the screening tab; it appears here instantly.
          </div>
        ) : (
          <div className="grid sm:grid-cols-2 xl:grid-cols-4 gap-3">
            {d.recent.map((r) => (
              <div key={r.id} className="rounded-xl overflow-hidden" style={{ background: "var(--surface-2)", border: "1px solid var(--border-soft)" }}>
                <img src={silImageUrl(r.id)} alt="" className="w-full h-28 object-cover" style={{ background: "#000" }} />
                <div className="p-2.5 text-xs">
                  <div className="flex items-center justify-between">
                    <span className="font-semibold text-sm">Risk {r.risk}</span>
                    <SeverityPill severity={r.severity} />
                  </div>
                  <div style={{ color: "var(--text-dim)" }}>
                    {r.district} · {r.occupation} · {r.years} yrs {r.tb_flag ? "· TB test" : ""}
                  </div>
                  <div style={{ color: "var(--text-faint)" }}>{new Date(r.ts).toLocaleString()}</div>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>

      <div className="text-xs" style={{ color: "var(--text-faint)" }}>
        District volumes and worksite readings are simulated for the demo; screenings run in this portal are real AI results.
      </div>
    </div>
  );
}
