"use client";
/* eslint-disable @next/next/no-img-element */
import { useEffect, useState } from "react";
import { compareEngines, CompareResult, EngineCatalogue, engineCatalogue, EngineId } from "@/lib/api";
import { DetectMode } from "@/lib/config";
import GroundPanel from "./GroundPanel";
import { useEngine } from "./useEngine";
import { GROUND_SAMPLES, GroundPreset } from "./samples";

const ICON: Record<string, string> = { detect: "🎯", segment: "◆", ground: "🔎", slm: "🧠" };

export function EngineSwitch({ accent = "#6c63ff" }: { accent?: string }) {
  const [eng, set] = useEngine();
  return (
    <div className="card p-4 flex items-center justify-between gap-4 flex-wrap">
      <div>
        <div className="font-semibold text-sm">Detection engine for this browser</div>
        <div className="text-xs mt-0.5" style={{ color: "var(--text-dim)" }}>
          Every module (snapshots, live cameras, camera wall) runs on the selected engine. Keep{" "}
          <b>LOVAIC</b> unless a client specifically asks for the compatibility engine.
        </div>
      </div>
      <div className="flex gap-1 p-1 rounded-full" style={{ background: "var(--surface-2)", border: "1px solid var(--border)" }}>
        {(
          [
            ["lovaic", "◆ LOVAIC Engine"],
            ["yolo", "Compatibility engine"],
          ] as [EngineId, string][]
        ).map(([id, label]) => (
          <button
            key={id}
            onClick={() => set(id)}
            className="rounded-full px-4 py-1.5 text-xs font-semibold"
            style={{
              cursor: "pointer",
              color: eng === id ? "#fff" : "var(--text-dim)",
              background: eng === id ? (id === "yolo" ? "var(--amber)" : accent) : "transparent",
            }}
          >
            {label}
          </button>
        ))}
      </div>
      {eng === "yolo" && (
        <div className="w-full text-xs p-2 rounded-lg" style={{ background: "#ffb34718", color: "var(--amber)" }}>
          Compatibility engine active — a third-party detector kept only for clients who require it. It carries a
          restrictive licence, so switch back to LOVAIC for commercial deployments.
        </div>
      )}
    </div>
  );
}

export function EngineFamily({ accent = "#6c63ff" }: { accent?: string }) {
  const [cat, setCat] = useState<EngineCatalogue | null>(null);
  const [err, setErr] = useState(false);
  useEffect(() => {
    engineCatalogue()
      .then(setCat)
      .catch(() => setErr(true));
  }, []);
  if (err)
    return (
      <div className="text-sm p-3 rounded-xl" style={{ background: "#ff5c7218", color: "var(--red)" }}>
        Backend unreachable.
      </div>
    );
  return (
    <div className="grid sm:grid-cols-2 xl:grid-cols-4 gap-4">
      {(cat?.models ?? []).map((m) => (
        <div key={m.id} className="card p-4 flex flex-col gap-2">
          <div className="flex items-center justify-between">
            <div className="text-2xl">{ICON[m.id] ?? "◆"}</div>
            <span
              className="pill"
              style={{
                fontSize: 10,
                color: m.status === "ready" ? "var(--green)" : m.status === "error" ? "var(--red)" : "var(--text-faint)",
                borderColor: m.status === "ready" ? "var(--green)" : "var(--border)",
              }}
            >
              {m.status === "ready" ? "● loaded" : m.status === "error" ? "unavailable" : "loads on demand"}
            </span>
          </div>
          <div className="font-bold" style={{ color: accent }}>
            {m.name}
          </div>
          <div className="text-sm">{m.task}</div>
          <div className="text-xs" style={{ color: "var(--text-dim)" }}>
            {m.use}
          </div>
          <div className="mt-auto pt-2 text-[11px] flex flex-col gap-0.5" style={{ color: "var(--text-faint)", borderTop: "1px solid var(--border-soft)" }}>
            <span>Built on {m.base}</span>
            <span>
              {m.license} · {m.runtime} · {m.speed}
            </span>
          </div>
        </div>
      ))}
      {!cat &&
        [0, 1, 2, 3].map((i) => (
          <div key={i} className="card p-4 text-sm" style={{ color: "var(--text-faint)", minHeight: 170 }}>
            Loading engine…
          </div>
        ))}
    </div>
  );
}

const COMPARE_SAMPLES: { label: string; url: string; mode: DetectMode }[] = [
  { label: "Crowd / hall", url: "/samples/students-queue.jpg", mode: "safety" },
  { label: "Site workers · PPE", url: "/engine/workers-helmets.jpg", mode: "ppe" },
  { label: "Garbage heap", url: "/engine/garbage-delhi.jpg", mode: "garbage" },
  { label: "Plastic in drain", url: "/engine/plastic-drain.jpg", mode: "garbage" },
  { label: "Kitchen · all objects", url: "/samples/kitchen.jpg", mode: "general" },
];

export function EngineCompare({ accent = "#6c63ff" }: { accent?: string }) {
  const [res, setRes] = useState<CompareResult | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);

  const run = async (s: (typeof COMPARE_SAMPLES)[number]) => {
    setBusy(s.url);
    setErr(null);
    try {
      const b = await (await fetch(s.url)).blob();
      setRes(await compareEngines(b, s.mode));
    } catch {
      setErr("Comparison failed — is the backend running?");
    } finally {
      setBusy(null);
    }
  };

  return (
    <div className="card p-5">
      <div className="font-semibold">⚖️ Same frame, two engines</div>
      <div className="text-xs mt-0.5 mb-3" style={{ color: "var(--text-dim)" }}>
        Run a frame through the LOVAIC Engine and the compatibility engine side by side.
      </div>
      <div className="flex gap-2 flex-wrap mb-4">
        {COMPARE_SAMPLES.map((s) => (
          <button key={s.url} className="pill" style={{ cursor: "pointer", fontSize: 12 }} onClick={() => run(s)} disabled={!!busy}>
            {busy === s.url ? "Running…" : s.label}
          </button>
        ))}
      </div>
      {err && <div className="text-xs mb-2" style={{ color: "var(--red)" }}>{err}</div>}
      {res ? (
        <div className="grid md:grid-cols-2 gap-4">
          {(["lovaic", "yolo"] as const).map((k) => {
            const side = res[k];
            const win = k === "lovaic";
            return (
              <div key={k} className="rounded-xl overflow-hidden" style={{ border: `1px solid ${win ? accent : "var(--border)"}` }}>
                <div
                  className="flex items-center justify-between px-3 py-2 text-xs font-semibold"
                  style={{ background: win ? accent : "var(--surface-2)", color: win ? "#fff" : "var(--text-dim)" }}
                >
                  <span>{side.engine}</span>
                  <span>
                    {side.objects} found · {side.latency_ms} ms
                  </span>
                </div>
                <img src={side.annotated_image} alt={side.engine} className="w-full" style={{ display: "block", background: "#000" }} />
                <div className="px-3 py-2 text-xs" style={{ color: "var(--text-dim)" }}>
                  {side.headline}
                </div>
              </div>
            );
          })}
        </div>
      ) : (
        <div className="text-sm p-6 text-center rounded-xl" style={{ background: "var(--surface-2)", color: "var(--text-faint)" }}>
          Pick a frame above to compare.
        </div>
      )}
    </div>
  );
}

const PLATFORM_PRESETS: GroundPreset[] = [
  { label: "🦺 PPE", prompts: ["person", "helmet", "safety vest"] },
  { label: "♻️ Plastic waste", prompts: ["plastic bag", "plastic bottle"] },
  { label: "🐄 Stray cattle", prompts: ["cow", "dog", "plastic bag"] },
  { label: "🍳 Kitchen hygiene", prompts: ["chef hat", "hairnet", "gloves", "apron"] },
  { label: "⛏️ Dust & workers", prompts: ["person", "helmet", "dust cloud"] },
];

export default function EngineShowcase({ accent = "#6c63ff" }: { accent?: string }) {
  return (
    <div className="flex flex-col gap-5">
      <EngineFamily accent={accent} />
      <EngineSwitch accent={accent} />
      <GroundPanel
        accent={accent}
        presets={PLATFORM_PRESETS}
        samples={[
          GROUND_SAMPLES.helmets,
          GROUND_SAMPLES.garbage,
          GROUND_SAMPLES.cow,
          GROUND_SAMPLES.drain,
          GROUND_SAMPLES.kitchen,
          GROUND_SAMPLES.quarry,
          GROUND_SAMPLES.street,
        ]}
      />
      <EngineCompare accent={accent} />
      <div className="text-[11px]" style={{ color: "var(--text-faint)" }}>
        LOVAIC Engine models: D-FINE (Apache-2.0), OmDet-Turbo (Apache-2.0), LRASPP-MobileNetV3 (BSD-3, torchvision),
        SmolVLM (Apache-2.0). Demo photos from Wikimedia Commons: garbage heap, Batla House — Aafi (CC BY-SA 4.0); plastic
        in drain, Tamale — Nimatu15 (CC BY-SA 4.0); cattle &amp; plastic — Earthinators (CC BY-SA 4.0); site workers,
        Himeji — Kojach (CC BY 2.0); road crew, Plaridel — FBenjr123 (CC BY-SA 4.0).
      </div>
    </div>
  );
}
