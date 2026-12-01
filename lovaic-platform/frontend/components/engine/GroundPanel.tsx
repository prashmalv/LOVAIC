"use client";
/* eslint-disable @next/next/no-img-element */
import { useCallback, useRef, useState } from "react";
import { ground, GroundResult } from "@/lib/api";

import { GroundPreset, GroundSample } from "./samples";

export type { GroundPreset, GroundSample } from "./samples";

export default function GroundPanel({
  accent = "#6c63ff",
  title = "LOVAIC Ground — find anything you can type",
  presets,
  samples,
  compact = false,
}: {
  accent?: string;
  title?: string;
  presets: GroundPreset[];
  samples: GroundSample[];
  compact?: boolean;
}) {
  const [text, setText] = useState(presets[0]?.prompts.join(", ") ?? "");
  const [file, setFile] = useState<File | Blob | null>(null);
  const [preview, setPreview] = useState<string | null>(null);
  const [res, setRes] = useState<GroundResult | null>(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [seg, setSeg] = useState(true);
  const inputRef = useRef<HTMLInputElement>(null);
  const reqId = useRef(0); // only the latest request may update the panel

  const run = useCallback(
    async (f: File | Blob | null, prompts: string) => {
      const items = prompts.split(",").map((p) => p.trim()).filter(Boolean);
      if (!f) {
        setErr("Pick a sample or upload a photo first.");
        return;
      }
      if (!items.length) {
        setErr("Type at least one thing to find, e.g. “helmet, plastic bag”.");
        return;
      }
      setErr(null);
      setBusy(true);
      setRes(null);
      const id = ++reqId.current;
      try {
        const r = await ground(f, items, { seg });
        if (id !== reqId.current) return; // a newer photo/prompt was chosen meanwhile
        if (r.error) setErr(r.error);
        else setRes(r);
      } catch {
        if (id === reqId.current) setErr("LOVAIC Ground is not reachable — is the backend running?");
      } finally {
        if (id === reqId.current) setBusy(false);
      }
    },
    [seg]
  );

  const pick = async (url: string) => {
    try {
      const b = await (await fetch(url)).blob();
      setFile(b);
      setPreview(url);
      setRes(null);
      run(b, text);
    } catch {
      setErr("Could not load the sample.");
    }
  };

  const onUpload = (f?: File | null) => {
    if (!f) return;
    setFile(f);
    setPreview(URL.createObjectURL(f));
    setRes(null);
    run(f, text);
  };

  return (
    <div className="card p-5">
      <div className="flex items-start justify-between gap-3 flex-wrap mb-1">
        <div>
          <div className="font-semibold">🔎 {title}</div>
          <div className="text-xs mt-0.5" style={{ color: "var(--text-dim)" }}>
            Open-vocabulary detection: type the objects in plain English — no data collection, no training. Ideal for a
            client&apos;s new requirement on day one.
          </div>
        </div>
        <span className="pill" style={{ fontSize: 10, color: accent, borderColor: accent }}>
          Zero-shot · Apache-2.0
        </span>
      </div>

      <div className={`grid ${compact ? "" : "lg:grid-cols-2"} gap-5 mt-4`}>
        <div className="flex flex-col gap-3">
          <div>
            <div className="text-xs uppercase tracking-wider mb-2" style={{ color: "var(--text-faint)" }}>
              1 · Pick a photo
            </div>
            <div className="flex gap-2 overflow-x-auto pb-1">
              {samples.map((s) => (
                <button
                  key={s.url}
                  onClick={() => pick(s.url)}
                  title={s.label}
                  className="shrink-0 rounded-lg overflow-hidden"
                  style={{
                    border: `1px solid ${preview === s.url ? accent : "var(--border)"}`,
                    cursor: "pointer",
                    width: 92,
                    background: "var(--surface-2)",
                  }}
                >
                  <img src={s.url} alt={s.label} style={{ width: 92, height: 58, objectFit: "cover", display: "block" }} />
                  <div className="text-[10px] px-1 py-1 text-center truncate" style={{ color: "var(--text-dim)" }}>
                    {s.label}
                  </div>
                </button>
              ))}
              <button
                onClick={() => inputRef.current?.click()}
                className="shrink-0 rounded-lg flex flex-col items-center justify-center text-[10px]"
                style={{ border: "1px dashed var(--border)", width: 92, height: 80, cursor: "pointer", color: "var(--text-dim)" }}
              >
                <span className="text-xl">📁</span>Upload
              </button>
              <input
                ref={inputRef}
                type="file"
                accept="image/*"
                hidden
                onChange={(e) => onUpload(e.target.files?.[0])}
              />
            </div>
          </div>

          <div>
            <div className="text-xs uppercase tracking-wider mb-2" style={{ color: "var(--text-faint)" }}>
              2 · Type what to find (comma-separated)
            </div>
            <div className="flex gap-2">
              <input
                value={text}
                onChange={(e) => setText(e.target.value)}
                onKeyDown={(e) => e.key === "Enter" && run(file, text)}
                placeholder="helmet, plastic bag, stray cow…"
                className="flex-1 rounded-lg px-3 py-2 text-sm"
                style={{ background: "var(--surface-2)", border: "1px solid var(--border)", color: "var(--text)" }}
              />
              <button className="btn btn-primary text-sm" disabled={busy} onClick={() => run(file, text)}>
                {busy ? "Finding…" : "Find"}
              </button>
            </div>
            <div className="flex gap-1.5 flex-wrap mt-2">
              {presets.map((p) => (
                <button
                  key={p.label}
                  className="pill"
                  style={{ cursor: "pointer", fontSize: 11 }}
                  onClick={() => {
                    const t = p.prompts.join(", ");
                    setText(t);
                    if (file) run(file, t);
                  }}
                >
                  {p.label}
                </button>
              ))}
              <label className="pill flex items-center gap-1" style={{ fontSize: 11, cursor: "pointer" }}>
                <input type="checkbox" checked={seg} onChange={(e) => setSeg(e.target.checked)} /> ◆ pixel masks
              </label>
            </div>
          </div>
          {err && (
            <div className="text-xs p-2 rounded-lg" style={{ background: "#ff5c7218", color: "var(--red)" }}>
              {err}
            </div>
          )}
        </div>

        <div className="flex flex-col gap-2">
          <div
            className="rounded-xl overflow-hidden flex items-center justify-center"
            style={{ background: "var(--surface-2)", minHeight: 240, border: "1px solid var(--border-soft)" }}
          >
            {preview ? (
              <img
                src={res?.annotated_image || preview}
                alt="result"
                style={{ maxHeight: 360, maxWidth: "100%", opacity: busy ? 0.5 : 1 }}
              />
            ) : (
              <div className="text-sm text-center p-6" style={{ color: "var(--text-faint)" }}>
                Pick a sample photo — LOVAIC Ground marks every match.
              </div>
            )}
          </div>
          {res && (
            <div className="flex flex-wrap items-center gap-1.5 text-xs">
              {Object.entries(res.found).map(([k, n]) => (
                <span
                  key={k}
                  className="pill"
                  style={{
                    fontSize: 11,
                    color: n > 0 ? "#fff" : "var(--text-faint)",
                    background: n > 0 ? accent : "transparent",
                    borderColor: n > 0 ? accent : "var(--border)",
                  }}
                >
                  {k}: {n}
                </span>
              ))}
              <span className="ml-auto" style={{ color: "var(--text-faint)" }}>
                {res.engine} · {(res.latency_ms / 1000).toFixed(1)} s
              </span>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
