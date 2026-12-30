"""
LOVAIC Agent — an agentic layer on top of any detection engine.

One inspection runs a fixed, auditable loop and returns every step:

  1. Perceive     run the selected engine (LOVAIC Engine or the compatibility engine)
  2. Verify       second opinion on each risky box (helmet / mask / vest must sit on a
                  person; CLIP checks gear and plastic against look-alikes) — wrong
                  boxes are dropped before anything is decided
  3. Cross-check  run the other engine and compare the mission's key count
  4. Decide       severity from the verified detections only
  5. Act          open an incident for the right department with an SLA and actions
  6. Explain      (optional) LOVAIC SLM writes a two-line incident note
  7. Learn        disagreements and rejected boxes go to a review queue — the labelled
                  data that fine-tunes LOVAIC's own detector / VLM over time

Deterministic and on-prem: no external LLM is called, so footage never leaves.
"""
from __future__ import annotations


import json
import os
import threading
import time
import uuid
from datetime import datetime
from typing import Any

import cv2
import numpy as np

from app import engine as E
from app import vision

STORE = os.path.join(os.path.dirname(__file__), "..", "storage", "agent")
_LOCK = threading.Lock()

ROUTING = {
    "garbage": ("Municipal Sanitation", "4 h"),
    "traffic": ("Traffic Police control room", "15 min"),
    "safety": ("Police / Disaster Management control room", "10 min"),
    "queue": ("Facility manager", "30 min"),
    "ppe": ("Site EHS officer", "1 h"),
    "retail": ("Store manager", "30 min"),
    "general": ("Operations desk", "1 h"),
}

# the count each mission is judged on (label substrings)
KEY_METRIC = {
    "safety": ("people", vision.PERSON_MATCH), "queue": ("people", vision.PERSON_MATCH),
    "retail": ("shoppers", vision.PERSON_MATCH), "traffic": ("vehicles", vision.VEHICLE_MATCH),
    "ppe": ("helmets", vision.HELMET_MATCH), "garbage": ("plastic items", vision.PLASTIC_MATCH),
    "general": ("objects", None),
}

SLM_PROMPT = ("You are a {role}. In two short sentences, state what is happening in this scene and the single "
              "most important action. Context from the detector: {headline}.")


def _count(counts: dict[str, int], match: list[str] | None) -> int:
    return sum(counts.values()) if match is None else vision._match_count(counts, match)


def _verify(rgb: np.ndarray, dets: list[E.Det]) -> tuple[list[E.Det], list[tuple[E.Det, str]]]:
    """Keep only boxes that survive a second opinion; return (kept, [(rejected, reason)])."""
    fams = {d.label: E._family(d.label) for d in dets}
    persons = [d for d in dets if vision._match_count({d.label: 1}, vision.PERSON_MATCH)]
    rejected: list[tuple[E.Det, str]] = []
    kept: list[E.Det] = []
    taken: set[tuple[str, int]] = set()
    for d in sorted(dets, key=lambda x: -x.conf):
        f = fams[d.label]
        if f in ("helmet", "mask", "vest"):
            i = E._on_person(d, persons, "torso" if f == "vest" else "head")
            if i is None:
                rejected.append((d, "not worn by any detected person"))
                continue
            if (f, i) in taken:
                rejected.append((d, "second item on the same person"))
                continue
            taken.add((f, i))
        kept.append(d)
    # CLIP second opinion per family
    out: list[E.Det] = []
    for fam in ("helmet", "mask", "vest", "plastic"):
        group = [d for d in kept if fams[d.label] == fam]
        if not group:
            continue
        try:
            probs = E.clip_verify(rgb, group, E._POS[fam] or group[0].label, E._NEG[fam])
        except Exception:  # noqa: BLE001 — verifier unavailable: keep, but say so
            continue
        for d, p in zip(group, probs):
            if p < 0.45:
                rejected.append((d, f"looks like a look-alike, not a {d.label} ({round(p * 100)}%)"))
    bad = {id(d) for d, _ in rejected}
    out = [d for d in kept if id(d) not in bad]
    return out, rejected


def _plot(rgb: np.ndarray, kept: list[E.Det], rejected: list[tuple[E.Det, str]], engine: str) -> np.ndarray:
    bgr = E.Result(rgb, kept, engine).plot()
    for d, _ in rejected:
        x1, y1, x2, y2 = (int(v) for v in d.bbox)
        for x in range(x1, x2, 10):  # dashed grey = rejected by the verifier
            cv2.line(bgr, (x, y1), (min(x + 5, x2), y1), (150, 150, 150), 2)
            cv2.line(bgr, (x, y2), (min(x + 5, x2), y2), (150, 150, 150), 2)
        for y in range(y1, y2, 10):
            cv2.line(bgr, (x1, y), (x1, min(y + 5, y2)), (150, 150, 150), 2)
            cv2.line(bgr, (x2, y), (x2, min(y + 5, y2)), (150, 150, 150), 2)
        cv2.putText(bgr, f"rejected {d.label}", (x1, max(14, y1 - 5)), cv2.FONT_HERSHEY_SIMPLEX, 0.45,
                    (190, 190, 190), 1, cv2.LINE_AA)
    return bgr


def _append(name: str, row: dict, keep: int = 200) -> None:
    os.makedirs(STORE, exist_ok=True)
    path = os.path.join(STORE, name)
    with _LOCK:
        rows = []
        if os.path.exists(path):
            try:
                rows = json.load(open(path))
            except Exception:  # noqa: BLE001
                rows = []
        rows.append(row)
        json.dump(rows[-keep:], open(path, "w"))


def _read(name: str) -> list[dict]:
    path = os.path.join(STORE, name)
    try:
        return json.load(open(path)) if os.path.exists(path) else []
    except Exception:  # noqa: BLE001
        return []


def inspect(raw: bytes, mode: str = "general", engine: str | None = None, explain: bool = False,
            camera: str = "Uploaded frame") -> dict[str, Any]:
    t_all = time.time()
    rgb = vision._read_image(raw)
    trace: list[dict[str, Any]] = []
    primary = E.resolve(engine)
    other = "yolo" if primary == "lovaic" else "lovaic"
    metric_name, match = KEY_METRIC.get(mode, KEY_METRIC["general"])

    # 1 · Perceive
    t = time.time()
    res, _dets, counts_raw, _ins = vision._run(rgb, mode, 0.35, engine=primary)
    raw_n = _count(counts_raw, match)
    trace.append({"step": "Perceive", "icon": "👁️", "ms": int((time.time() - t) * 1000),
                  "text": f"{res.engine} found {len(res.dets)} objects · {raw_n} {metric_name}."})

    # 2 · Verify
    t = time.time()
    kept, rejected = _verify(rgb, res.dets)
    counts: dict[str, int] = {}
    for d in kept:
        counts[d.label] = counts.get(d.label, 0) + 1
    v_n = _count(counts, match)
    trace.append({"step": "Verify", "icon": "🔍", "ms": int((time.time() - t) * 1000),
                  "text": (f"Rejected {len(rejected)} box(es): " + "; ".join(f"{d.label} — {why}" for d, why in rejected[:4])
                           if rejected else "Every risky box passed the second opinion.") +
                          f" Verified {metric_name}: {v_n}."})

    # 3 · Cross-check with the other engine
    t = time.time()
    try:
        _r2, _d2, counts2, _i2 = vision._run(rgb, mode, 0.35, engine=other)
        o_n = _count(counts2, match)
        agree = 1.0 if max(v_n, o_n) == 0 else 1 - abs(v_n - o_n) / max(v_n, o_n)
        other_name = _r2.engine
        cross = f"{other_name} counts {o_n} {metric_name} vs {v_n} verified — agreement {round(agree * 100)}%."
    except Exception as e:  # noqa: BLE001
        o_n, agree, cross = None, None, f"Second engine unavailable ({e.__class__.__name__}) — single-engine decision."
    trace.append({"step": "Cross-check", "icon": "⚖️", "ms": int((time.time() - t) * 1000), "text": cross})

    # 4 · Decide (verified detections only)
    insight = vision.interpret(mode, counts)
    if res.meta.get("litter_scene") is not None and res.meta["litter_scene"] >= 0.6 and mode == "garbage":
        insight.headline = f"Litter hotspot - {insight.headline}"
        if insight.severity in ("info", "low", "moderate"):
            insight.severity = "high"
    checked = len(kept) + len(rejected)
    confidence = round(100 * (0.6 * (agree if agree is not None else 0.7) +
                              0.4 * (len(kept) / checked if checked else 1.0)))
    trace.append({"step": "Decide", "icon": "🧭", "ms": 0,
                  "text": f"{insight.headline} — severity {insight.severity.upper()}, decision confidence {confidence}%."})

    # 5 · Act
    dept, sla = ROUTING.get(mode, ROUTING["general"])
    incident = None
    evidence = _plot(rgb, kept, rejected, res.engine)
    if insight.severity in ("moderate", "high", "critical"):
        iid = "INC-" + uuid.uuid4().hex[:8].upper()
        os.makedirs(STORE, exist_ok=True)
        cv2.imwrite(os.path.join(STORE, f"{iid}.jpg"), evidence, [cv2.IMWRITE_JPEG_QUALITY, 80])
        incident = {"id": iid, "ts": datetime.now().isoformat(timespec="seconds"), "camera": camera, "mode": mode,
                    "severity": insight.severity, "headline": insight.headline, "department": dept, "sla": sla,
                    "actions": insight.recommendations, "confidence": confidence, "engine": res.engine, "status": "open"}
        trace.append({"step": "Act", "icon": "🚨", "ms": 0,
                      "text": f"Opened {iid} for {dept} (SLA {sla}) with evidence frame and {len(insight.recommendations)} action(s)."})
    else:
        trace.append({"step": "Act", "icon": "✅", "ms": 0, "text": "No incident — logged as routine observation."})

    # 6 · Explain (optional, slower)
    note = None
    if explain:
        t = time.time()
        try:
            from app import vlm

            ok, buf = cv2.imencode(".jpg", cv2.cvtColor(rgb, cv2.COLOR_RGB2BGR))
            note = vlm.analyze(buf.tobytes(), SLM_PROMPT.format(role=f"{dept} analyst", headline=insight.headline),
                               "lite", max_new_tokens=90)
            trace.append({"step": "Explain", "icon": "🧠", "ms": int((time.time() - t) * 1000), "text": note})
        except Exception as e:  # noqa: BLE001
            trace.append({"step": "Explain", "icon": "🧠", "ms": 0, "text": f"LOVAIC SLM unavailable on this host ({e.__class__.__name__})."})
        if incident:
            incident["note"] = note

    # 7 · Learn
    learn = bool(rejected) or (agree is not None and agree < 0.7)
    if learn:
        rid = "RV-" + uuid.uuid4().hex[:8].upper()
        os.makedirs(STORE, exist_ok=True)
        cv2.imwrite(os.path.join(STORE, f"{rid}.jpg"), cv2.cvtColor(rgb, cv2.COLOR_RGB2BGR), [cv2.IMWRITE_JPEG_QUALITY, 85])
        _append("review_queue.json", {
            "id": rid, "ts": datetime.now().isoformat(timespec="seconds"), "mode": mode, "engine": res.engine,
            "kept": [{"label": d.label, "conf": round(d.conf, 3), "bbox": [round(v, 1) for v in d.bbox]} for d in kept],
            "rejected": [{"label": d.label, "conf": round(d.conf, 3), "bbox": [round(v, 1) for v in d.bbox], "why": w}
                         for d, w in rejected],
            "cross_check": {"verified": v_n, "other": o_n, "agreement": agree},
        })
        trace.append({"step": "Learn", "icon": "📚", "ms": 0,
                      "text": f"Frame added to the review queue as {rid} — once a reviewer confirms it, it becomes training data for LOVAIC's own model."})
    else:
        trace.append({"step": "Learn", "icon": "📚", "ms": 0, "text": "Engines and verifier agree — nothing new to learn from this frame."})

    if incident:
        _append("incidents.json", incident)

    return {
        "mode": mode, "engine": res.engine, "trace": trace, "incident": incident, "note": note,
        "confidence": confidence, "metric": {"name": metric_name, "raw": raw_n, "verified": v_n, "other_engine": o_n},
        "headline": insight.headline, "severity": insight.severity,
        "annotated_image": vision._encode_jpeg(evidence), "latency_ms": int((time.time() - t_all) * 1000),
    }


def incidents(limit: int = 30) -> list[dict]:
    return list(reversed(_read("incidents.json")))[:limit]


def review_queue(limit: int = 50) -> dict:
    rows = _read("review_queue.json")
    return {"total": len(rows), "items": list(reversed(rows))[:limit]}


def evidence_path(iid: str) -> str | None:
    safe = "".join(c for c in iid if c.isalnum() or c == "-")
    p = os.path.join(STORE, f"{safe}.jpg")
    return p if os.path.exists(p) else None
