"use client";
import { useSyncExternalStore } from "react";
import { ENGINE_EVENT, EngineId, getEngine, setEngine } from "@/lib/api";

function subscribe(cb: () => void): () => void {
  window.addEventListener(ENGINE_EVENT, cb);
  window.addEventListener("storage", cb); // other tabs
  return () => {
    window.removeEventListener(ENGINE_EVENT, cb);
    window.removeEventListener("storage", cb);
  };
}

/** Current detection engine for this browser (LOVAIC by default), kept in sync across components and tabs. */
export function useEngine(): [EngineId, (e: EngineId) => void] {
  const eng = useSyncExternalStore(subscribe, getEngine, () => "lovaic" as EngineId);
  return [eng, setEngine];
}
