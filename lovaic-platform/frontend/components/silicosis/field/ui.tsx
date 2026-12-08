"use client";
import { FieldResult } from "@/lib/api";

export const ACC = "#ff8a4c";
export const TIER_C: Record<string, string> = { High: "var(--red)", Borderline: "var(--amber)", Low: "var(--green)" };

export function Field({
  label, value, onChange, type = "text", placeholder, step,
}: {
  label: string; value: string | number | null; onChange: (v: string | number | null) => void;
  type?: string; placeholder?: string; step?: string;
}) {
  return (
    <label className="block text-xs mb-3" style={{ color: "var(--text-dim)" }}>
      {label}
      <input
        type={type}
        step={step}
        value={value ?? ""}
        placeholder={placeholder}
        onChange={(e) => onChange(type === "number" ? (e.target.value === "" ? null : parseFloat(e.target.value)) : e.target.value)}
        className="w-full mt-1 rounded-lg px-3 py-2 text-sm"
        style={{ background: "var(--surface-2)", border: "1px solid var(--border)", color: "var(--text)" }}
      />
    </label>
  );
}

export function Sel({
  label, value, onChange, options,
}: {
  label: string; value: string | number; onChange: (v: string) => void; options: [string | number, string][];
}) {
  return (
    <label className="block text-xs mb-3" style={{ color: "var(--text-dim)" }}>
      {label}
      <select
        value={value}
        onChange={(e) => onChange(e.target.value)}
        className="w-full mt-1 rounded-lg px-3 py-2 text-sm"
        style={{ background: "var(--surface-2)", border: "1px solid var(--border)", color: "var(--text)" }}
      >
        {options.map(([v, l]) => (
          <option key={String(v)} value={v}>{l}</option>
        ))}
      </select>
    </label>
  );
}

export function Check({ label, checked, onChange }: { label: string; checked: boolean; onChange: (v: boolean) => void }) {
  return (
    <label className="flex items-center gap-2.5 text-sm mb-2 cursor-pointer">
      <input type="checkbox" checked={checked} onChange={(e) => onChange(e.target.checked)} style={{ width: 18, height: 18, accentColor: ACC }} />
      {label}
    </label>
  );
}

export function TierPill({ tier, text }: { tier: string; text?: string }) {
  const c = TIER_C[tier] ?? "var(--text-dim)";
  return (
    <span className="pill" style={{ fontSize: 11, color: "#fff", background: c, borderColor: c }}>
      {text ?? `${tier} risk`}
    </span>
  );
}

export function TbPill() {
  return <span className="pill" style={{ fontSize: 11, color: "#fff", background: "#222", borderColor: "#555" }}>Presumptive TB</span>;
}

export function ResultBlock({ R, compact = false }: { R: FieldResult; compact?: boolean }) {
  return (
    <div>
      <div className="flex gap-4 items-center flex-wrap">
        <div className={compact ? "text-4xl font-extrabold" : "text-5xl font-extrabold"}>{R.score}</div>
        <div className="flex flex-col gap-1">
          <div className="flex gap-1 flex-wrap">
            <TierPill tier={R.tier} />
            {R.tb && <TbPill />}
          </div>
          <div className="text-xs" style={{ color: "var(--text-faint)" }}>{R.confidence}</div>
        </div>
      </div>
      <div className="relative h-3 rounded-full mt-3"
        style={{ background: "linear-gradient(90deg, var(--green) 0 35%, var(--amber) 35% 60%, var(--red) 60%)" }}>
        <i className="absolute -top-1.5 w-1 h-6 rounded" style={{ left: `calc(${R.score}% - 2px)`, background: "var(--text)", transition: "left .4s" }} />
      </div>
      <div className="flex justify-between text-[10px] mt-1" style={{ color: "var(--text-faint)" }}>
        <span>0 Low</span><span>35 Borderline</span><span>60 High</span><span>100</span>
      </div>
      <div className="mt-3 flex flex-col gap-1.5">
        {R.parts.map(([n, v, m]) => (
          <div key={n} className="grid grid-cols-[86px_1fr_62px] gap-2 items-center text-xs">
            <span style={{ color: "var(--text-dim)" }}>{n}</span>
            <div className="h-2 rounded" style={{ background: "var(--border)" }}>
              <div className="h-2 rounded" style={{ width: `${v == null ? 0 : (100 * v) / m}%`, background: ACC }} />
            </div>
            <span className="text-right">{v == null ? "not done" : `${Math.round(v)}/${m}`}</span>
          </div>
        ))}
      </div>
      {R.why.length > 0 ? (
        <ul className="text-xs mt-3 pl-4 flex flex-col gap-0.5" style={{ listStyle: "disc" }}>
          {R.why.map((w) => <li key={w}>{w}</li>)}
        </ul>
      ) : (
        <p className="text-xs mt-3" style={{ color: "var(--text-dim)" }}>No major risk factors found.</p>
      )}
      <div className="text-xs mt-3 p-2.5 rounded-lg" style={{ borderLeft: `4px solid ${ACC}`, background: "var(--surface-2)" }}>
        <b>Next action:</b> {R.next_action}
      </div>
    </div>
  );
}
