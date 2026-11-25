"use client";
/* eslint-disable @next/next/no-img-element */
import { useEffect, useState } from "react";
import { AgriDashboard as Dash, agriDashboard, agriImageUrl } from "@/lib/api";
import { BarList, TrendArea } from "@/components/charts";
import { KpiCard, SeverityPill } from "@/components/ui";

/* State Agriculture Command — outbreak intelligence built from every farmer diagnosis. */

// Rajasthan bounding box for the district bubble map.
const LAT = [23.0, 30.3];
const LON = [69.4, 78.4];

export default function AgriDashboard({ refreshKey = 0 }: { refreshKey?: number }) {
  const [d, setD] = useState<Dash | null>(null);
  const [err, setErr] = useState(false);
  const [hover, setHover] = useState<string | null>(null);

  useEffect(() => {
    agriDashboard()
      .then(setD)
      .catch(() => setErr(true));
  }, [refreshKey]);

  if (err)
    return (
      <div className="text-sm p-3 rounded-xl" style={{ background: "#ff5c7218", color: "var(--red)" }}>
        Backend unreachable.
      </div>
    );
  if (!d) return <div className="text-sm" style={{ color: "var(--text-dim)" }}>Loading state agri intelligence…</div>;

  const max = Math.max(...d.districts.map((x) => x.reports), 1);
  const W = 420;
  const H = 400;
  const px = (lon: number) => ((lon - LON[0]) / (LON[1] - LON[0])) * W;
  const py = (lat: number) => H - ((lat - LAT[0]) / (LAT[1] - LAT[0])) * H;
  const hov = d.districts.find((x) => x.district === hover);

  return (
    <div className="flex flex-col gap-6">
      <div className="grid grid-cols-2 md:grid-cols-4 gap-4">
        {d.kpis.map((k) => (
          <KpiCard key={k.label} kpi={k} accent="var(--green)" />
        ))}
      </div>

      <div className="grid lg:grid-cols-5 gap-6">
        {/* District map */}
        <div className="card p-5 lg:col-span-2">
          <div className="flex items-center justify-between mb-2">
            <div className="font-semibold">District outbreak map · 7 days</div>
            <span className="text-xs" style={{ color: "var(--text-faint)" }}>
              bubble = diagnoses
            </span>
          </div>
          <div className="relative">
            <svg viewBox={`0 0 ${W} ${H}`} width="100%" style={{ display: "block" }}>
              {d.districts.map((x) => {
                const r = 6 + 22 * Math.sqrt(x.reports / max);
                const c = x.alert ? "var(--red)" : "var(--green)";
                return (
                  <g key={x.district} onMouseEnter={() => setHover(x.district)} onMouseLeave={() => setHover(null)} style={{ cursor: "pointer" }}>
                    {x.alert && (
                      <circle cx={px(x.lon)} cy={py(x.lat)} r={r + 6} fill="none" stroke={c} strokeOpacity={0.5}>
                        <animate attributeName="r" values={`${r};${r + 10};${r}`} dur="2s" repeatCount="indefinite" />
                      </circle>
                    )}
                    <circle cx={px(x.lon)} cy={py(x.lat)} r={r} fill={c} fillOpacity={0.28} stroke={c} />
                    <text x={px(x.lon)} y={py(x.lat) + r + 11} textAnchor="middle" fontSize="10" fill="var(--text-dim)">
                      {x.district}
                    </text>
                  </g>
                );
              })}
            </svg>
            {hov && (
              <div className="absolute top-2 right-2 card p-3 text-xs" style={{ minWidth: 170 }}>
                <div className="font-bold text-sm">
                  {hov.district} · {hov.hi}
                </div>
                <div style={{ color: "var(--text-dim)" }}>{hov.reports} diagnoses (7d)</div>
                <div style={{ color: "var(--text-dim)" }}>Top: {hov.top}</div>
                {hov.alert && <div style={{ color: "var(--red)" }}>● outbreak alert</div>}
              </div>
            )}
          </div>
        </div>

        {/* Alerts */}
        <div className="card p-5 lg:col-span-3">
          <div className="font-semibold mb-3">🚨 Early-warning outbreak alerts</div>
          {d.alerts.length === 0 && (
            <div className="text-sm" style={{ color: "var(--text-dim)" }}>
              No unusual spikes in the last 3 days.
            </div>
          )}
          <div className="flex flex-col gap-3">
            {d.alerts.map((a) => (
              <div key={a.district + a.disease} className="p-3 rounded-xl" style={{ background: "var(--surface-2)", border: "1px solid var(--border-soft)" }}>
                <div className="flex items-center justify-between gap-2">
                  <div className="font-semibold text-sm">
                    {a.disease_en} ({a.crop_hi}) — {a.district}
                  </div>
                  <SeverityPill severity={a.severity} />
                </div>
                <div className="text-xs mt-1" style={{ color: "var(--text-dim)" }}>
                  {a.reports_3d} farmer reports in 3 days · {a.ratio}× the normal rate
                </div>
                <div className="text-xs mt-1.5" style={{ color: "var(--teal)" }}>
                  → {a.action}
                </div>
              </div>
            ))}
          </div>
        </div>
      </div>

      <div className="grid lg:grid-cols-2 gap-6">
        <div className="card p-5">
          <div className="font-semibold mb-2">Diagnoses per day · statewide</div>
          <TrendArea series={d.trend} color="#22e0a1" />
        </div>
        <div className="card p-5">
          <div className="font-semibold mb-2">Top problems this week</div>
          <BarList data={d.breakdown} color="#22e0a1" />
        </div>
      </div>

      <div className="card p-5">
        <div className="flex items-center justify-between mb-3">
          <div className="font-semibold">Live field reports from the app</div>
          <span className="text-xs" style={{ color: "var(--text-faint)" }}>
            {d.real_reports} real · {d.feedback_pool.toLocaleString()} farmer confirmations feed retraining
          </span>
        </div>
        {d.recent.length === 0 ? (
          <div className="text-sm" style={{ color: "var(--text-dim)" }}>
            No app diagnoses yet — try the farmer app; each photo appears here instantly.
          </div>
        ) : (
          <div className="grid sm:grid-cols-2 xl:grid-cols-4 gap-3">
            {d.recent.map((r) => (
              <div key={r.id} className="rounded-xl overflow-hidden" style={{ background: "var(--surface-2)", border: "1px solid var(--border-soft)" }}>
                <img src={agriImageUrl(r.id)} alt="" className="w-full h-28 object-cover" />
                <div className="p-2.5 text-xs">
                  <div className="font-semibold text-sm">{r.label_en}</div>
                  <div style={{ color: "var(--text-dim)" }}>
                    {r.crop_hi} · {r.district} · {Math.round(r.conf * 100)}%
                  </div>
                  <div style={{ color: "var(--text-faint)" }}>
                    {new Date(r.ts).toLocaleString()} {r.feedback ? `· farmer: ${r.feedback}` : ""}
                  </div>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>

      <div className="text-xs" style={{ color: "var(--text-faint)" }}>
        Historical volumes are simulated for the demo; diagnoses made in the farmer app are real and stored for retraining.
      </div>
    </div>
  );
}
