"""
Core computer-vision layer for the LOVAIC platform.

One engine powers every "real" module; each vertical is just a different
*interpretation* of the same detections.

Engines (see app/engine.py):
  • LOVAIC Engine (default) — LOVAIC Detect / Segment / Ground, Apache-2.0 / BSD-3.
  • YOLOv8 (backup)         — Ultralytics, AGPL-3.0. Used only when a request
    asks for it (engine="yolo") or the server runs with LOVAIC_ENGINE=yolo.
"""
from __future__ import annotations

import base64
import io
import re
from dataclasses import dataclass, field
from typing import Any

import cv2
import numpy as np
from PIL import Image

from app import engine as lovaic_engine
from app.engine import Det, Result

# ---------------------------------------------------------------------------
# YOLO backup — model registry
#
# The platform is model-agnostic: one detection backbone per "task family",
# loaded lazily and cached. This is the plug-in point — drop in a custom
# fine-tuned weight (e.g. a plastic-waste or PPE model) via env var and the
# whole product uses it, no other code change.
#
#   LOVAIC_MODEL_COCO    default "yolo11s.pt"       (person / vehicles / common objects)
#   LOVAIC_MODEL_OIV7    default "yolov8n-oiv7.pt"  (Open Images V7: Plastic bag, Helmet, ...)
#   LOVAIC_MODEL_CUSTOM  optional path to your own fine-tuned .pt (wins for its modes)
# ---------------------------------------------------------------------------
import os

_MODELS: dict[str, Any] = {}

_MODEL_FILES = {
    # YOLO26s — Ultralytics' newest family (NMS-free capable, edge-optimised).
    # On our samples it matches YOLO11s at the same ~50 ms CPU speed.
    "coco": os.getenv("LOVAIC_MODEL_COCO", "yolo26s.pt"),
    # Open Images V7 gives real waste/PPE vocabulary (Plastic bag, Tin can, Helmet…)
    "oiv7": os.getenv("LOVAIC_MODEL_OIV7", "yolov8n-oiv7.pt"),
    # Instance segmentation: pixel-level masks (not just boxes) — LOVAIC's edge.
    "seg": os.getenv("LOVAIC_MODEL_SEG", "yolo26s-seg.pt"),
    # YOLOE-26: open-vocabulary YOLO26 (text prompts). Finds helmets that the
    # Open Images V7 model never detected on our site photos.
    "ppe": os.getenv("LOVAIC_MODEL_PPE", "yoloe-26s-seg.pt"),
    "custom": os.getenv("LOVAIC_MODEL_CUSTOM", ""),
}

# Which model each detection mode prefers; falls back to COCO if it can't load.
MODE_MODEL = {
    "garbage": "oiv7",   # plastic / litter vocabulary
    "ppe": "ppe",        # YOLOE-26 prompted for person / helmet / safety vest
    "traffic": "coco",
    "queue": "coco",
    "safety": "coco",
    "retail": "coco",
    "general": "coco",
}

# LOVAIC Ground prompt sets (prompt → min confidence) for modes whose
# vocabulary is beyond the 80 COCO classes. Thresholds were tuned on Indian
# street-waste and construction-site photos.
GROUND_MODES: dict[str, dict[str, float]] = {
    "garbage": {"plastic bag": 0.35, "plastic bottle": 0.35, "food wrapper": 0.4, "tin can": 0.4},
    "ppe": {"person": 0.35, "helmet": 0.4, "safety vest": 0.35},
}

# Accuracy safeguards (litter-scene check, gear-on-person, CLIP second opinion,
# tiling) live in lovaic_engine.ground_pipeline.


YOLOE_CLASSES = {"ppe": ["person", "helmet", "safety vest"]}


def _load(model_key: str):
    from ultralytics import YOLO

    name = _MODEL_FILES.get(model_key) or ""
    if not name:
        raise ValueError(f"no weight configured for '{model_key}'")
    if name.startswith("yoloe"):
        from ultralytics import YOLOE

        m = YOLOE(name)
        m.set_classes(YOLOE_CLASSES.get(model_key, ["person"]))
        return m
    return YOLO(name)


def get_model(model_key: str = "coco"):
    """Lazy-load + cache a model by key, gracefully falling back to COCO."""
    # A configured custom weight overrides the requested family (single custom demo).
    if model_key in ("oiv7", "coco") and _MODEL_FILES.get("custom"):
        model_key_eff = "custom"
    else:
        model_key_eff = model_key
    if model_key_eff not in _MODELS:
        try:
            _MODELS[model_key_eff] = _load(model_key_eff)
        except Exception:
            # download failed / offline / bad path → fall back to COCO nano
            if "coco" not in _MODELS:
                _MODELS["coco"] = _load("coco")
            _MODELS[model_key_eff] = _MODELS["coco"]
    return _MODELS[model_key_eff]


# ---------------------------------------------------------------------------
# Vertical configuration
#
# Counting is matcher-based (case-insensitive substring), so the SAME logic
# works whether the label comes from COCO ("bottle") or Open Images
# ("Plastic bag", "Tin can") or your custom model ("plastic_waste").
# ---------------------------------------------------------------------------

VEHICLE_MATCH = ["car", "taxi", "truck", "bus", "motorcycle", "bicycle", "van",
                 "vehicle", "train", "auto", "rickshaw"]
PLASTIC_MATCH = ["bottle", "cup", "wine glass", "plastic", "tin can", "can",
                 "waste", "garbage", "trash", "packaging", "wrapper", "container", "litter"]
PERSON_MATCH = ["person", "man", "woman", "boy", "girl", "pedestrian"]
HELMET_MATCH = ["helmet", "hard hat", "hardhat"]


def _match_count(counts: dict[str, int], needles: list[str]) -> int:
    """Word-boundary matcher — 'man' matches label 'Man' but NOT 'Human face'.

    Single-word needles match whole tokens; multi-word needles ('tin can')
    match as a substring. Keeps counting robust across COCO / OIV7 / custom
    label vocabularies.
    """
    total = 0
    for label, n in counts.items():
        low = label.lower()
        tokens = set(re.findall(r"[a-z]+", low))
        for k in needles:
            if (" " in k and k in low) or (" " not in k and k in tokens):
                total += n
                break
    return total


@dataclass
class Insight:
    headline: str
    severity: str  # "low" | "moderate" | "high" | "critical" | "info"
    metrics: dict[str, Any] = field(default_factory=dict)
    recommendations: list[str] = field(default_factory=list)


def _severity_from_count(count: int, thresholds: tuple[int, int, int]) -> str:
    low, mod, high = thresholds
    if count >= high:
        return "critical"
    if count >= mod:
        return "high"
    if count >= low:
        return "moderate"
    return "low"


def interpret(mode: str, counts: dict[str, int]) -> Insight:
    """Turn raw class counts into a vertical-specific insight + action list."""
    total = sum(counts.values())

    if mode == "garbage":
        plastic = _match_count(counts, PLASTIC_MATCH)
        sev = _severity_from_count(plastic, (1, 4, 8))
        recs = [
            "Log geo-tagged litter incident to the Municipal Waste dashboard.",
            "Dispatch nearest sanitation crew for spot collection.",
        ]
        if plastic >= 4:
            recs.append("Flag location as a recurring hotspot — schedule a fixed pickup route.")
        if plastic >= 8:
            recs.append("Recommend an additional segregated dustbin within 50m radius.")
        return Insight(
            headline=f"{plastic} plastic-waste item(s) detected",
            severity="info" if plastic == 0 else sev,
            metrics={"plastic_items": plastic, "total_objects": total},
            recommendations=recs if plastic else ["Zone is clean — no action required."],
        )

    if mode == "traffic":
        vehicles = _match_count(counts, VEHICLE_MATCH)
        people = _match_count(counts, PERSON_MATCH)
        sev = _severity_from_count(vehicles, (5, 12, 20))
        congestion = {"low": "Free-flowing", "moderate": "Building up",
                      "high": "Congested", "critical": "Gridlock"}[sev]
        recs = [
            f"Signal timing suggestion: extend green phase for the busy approach.",
        ]
        if sev in ("high", "critical"):
            recs += [
                "Alert traffic control room — deploy officer at junction.",
                "Trigger dynamic re-routing on connected message boards.",
            ]
        return Insight(
            headline=f"{vehicles} vehicles · flow: {congestion}",
            severity=sev,
            metrics={"vehicles": vehicles, "pedestrians": people, "flow": congestion},
            recommendations=recs,
        )

    if mode == "queue":
        people = _match_count(counts, PERSON_MATCH)
        sev = _severity_from_count(people, (4, 8, 15))
        wait = people * 2  # ~2 min/person heuristic
        recs = []
        if sev in ("high", "critical"):
            recs += [
                "Open an additional service counter.",
                "Push token-based appointment slots to the citizen app.",
            ]
        else:
            recs.append("Staffing adequate for current footfall.")
        return Insight(
            headline=f"{people} people in queue · ~{wait} min wait",
            severity=sev,
            metrics={"queue_length": people, "est_wait_min": wait},
            recommendations=recs,
        )

    if mode == "safety":
        people = _match_count(counts, PERSON_MATCH)
        sev = _severity_from_count(people, (10, 25, 50))
        density = {"low": "Sparse", "moderate": "Normal",
                   "high": "Crowded", "critical": "Overcrowded — stampede risk"}[sev]
        recs = ["Continuous monitoring active."]
        if sev in ("high", "critical"):
            recs = [
                "Raise crowd-density alert to the control room.",
                "Restrict further entry / open alternate exits.",
                "Position response team at the high-density zone.",
            ]
        return Insight(
            headline=f"{people} persons · crowd: {density}",
            severity=sev,
            metrics={"person_count": people, "crowd_level": density},
            recommendations=recs,
        )

    if mode == "retail":
        people = _match_count(counts, PERSON_MATCH)
        sev = _severity_from_count(people, (3, 8, 15))
        recs = ["Footfall within normal range."]
        if sev in ("high", "critical"):
            recs = [
                "Peak footfall — deploy floor staff to reduce checkout wait.",
                "Promote fast-moving combos near the entrance.",
            ]
        return Insight(
            headline=f"{people} shoppers in frame",
            severity="info" if people == 0 else sev,
            metrics={"shoppers": people, "objects_on_shelf": total - people},
            recommendations=recs,
        )

    if mode == "ppe":
        people = _match_count(counts, PERSON_MATCH)
        helmets = _match_count(counts, HELMET_MATCH)
        missing = max(people - helmets, 0)
        compliance = 100 if people == 0 else round(min(helmets, people) / people * 100)
        sev = "low" if missing == 0 else "high" if missing >= 3 else "moderate"
        recs = ["PPE compliance within policy."]
        if missing > 0:
            recs = [
                f"{missing} worker(s) without detected head protection — flag to floor supervisor.",
                "Trigger PPE non-compliance alert on the shop-floor dashboard.",
                "Log incident for the EHS audit trail.",
            ]
        return Insight(
            headline=f"PPE compliance {compliance}% · {people} workers, {helmets} helmets",
            severity="info" if people == 0 else sev,
            metrics={"workers": people, "helmets": helmets, "missing_ppe": missing,
                     "compliance_pct": compliance},
            recommendations=recs,
        )

    # general / fallback
    return Insight(
        headline=f"{total} objects detected across {len(counts)} classes",
        severity="info",
        metrics={"total_objects": total, "classes": len(counts)},
        recommendations=[],
    )


# ---------------------------------------------------------------------------
# Detection
# ---------------------------------------------------------------------------

def _read_image(raw: bytes) -> np.ndarray:
    img = Image.open(io.BytesIO(raw)).convert("RGB")
    return np.array(img)  # RGB


def _encode_jpeg(bgr: np.ndarray) -> str:
    ok, buf = cv2.imencode(".jpg", bgr, [cv2.IMWRITE_JPEG_QUALITY, 85])
    if not ok:
        return ""
    return "data:image/jpeg;base64," + base64.b64encode(buf).decode("ascii")


# Per-mode class whitelist (substring match on model class names). Keeps the
# engine from counting irrelevant objects — e.g. YOLO mislabelling a dense crowd
# as "teddy bear". `None` = no filter. A request can override with its own list.
MODE_CLASSES: dict[str, list[str] | None] = {
    "safety": PERSON_MATCH,
    "queue": PERSON_MATCH,
    "retail": PERSON_MATCH,
    "traffic": VEHICLE_MATCH + PERSON_MATCH,
    "garbage": PLASTIC_MATCH,
    "ppe": PERSON_MATCH + HELMET_MATCH,
    "general": None,
}


def _run_yolo(rgb: np.ndarray, mode: str, conf: float, model_key: str | None,
              keep: list[str] | None) -> Result:
    """YOLO backup path → engine-neutral Result (masks from polygons, exact in image coords)."""
    model = get_model(model_key or MODE_MODEL.get(mode, "coco"))
    predict_kw: dict[str, Any] = {}
    if keep:
        ids = [i for i, n in model.names.items() if any(k in n.lower() for k in keep)]
        if ids:
            predict_kw["classes"] = ids
    r = model.predict(rgb, conf=conf, verbose=False, **predict_kw)[0]
    h, w = rgb.shape[:2]
    polys = r.masks.xy if getattr(r, "masks", None) is not None else None
    dets: list[Det] = []
    if r.boxes is not None:
        for i, box in enumerate(r.boxes):
            mask = None
            if polys is not None and i < len(polys) and len(polys[i]) >= 3:
                mask = np.zeros((h, w), dtype=np.uint8)
                cv2.fillPoly(mask, [np.round(polys[i]).astype(np.int32)], 1)
                mask = mask.astype(bool)
            dets.append(Det(r.names[int(box.cls[0])], float(box.conf[0]),
                            [float(x) for x in box.xyxy[0].tolist()], mask))
    return Result(rgb, dets, "Compatibility engine" + (" · segmentation" if polys is not None else ""))


def _run_lovaic(rgb: np.ndarray, mode: str, conf: float, seg: bool,
                classes: list[str] | None, keep: list[str] | None, fast: bool = False) -> Result:
    """LOVAIC Engine routing: Detect for COCO vocabulary, Ground for everything else."""
    det = lovaic_engine.get("detect")
    prompts: dict[str, float] | None = None
    if classes:
        # anything the 80-class detector doesn't know → open-vocabulary Ground
        if any(not any(c in n.lower() for n in det.labels) for c in classes):
            prompts = {c: max(conf, 0.3) for c in classes}
    elif mode in GROUND_MODES:
        prompts = dict(GROUND_MODES[mode])

    meta: dict[str, Any] = {}
    if prompts is not None:
        dets, meta = lovaic_engine.ground_pipeline(rgb, prompts, fast=fast)
        name = "LOVAIC Ground"
    else:
        dets = det(rgb, conf, det.class_ids(keep))
        name = "LOVAIC Detect"
        if mode == "traffic" and not fast:
            try:
                lovaic_engine.refine_vehicles(rgb, dets)   # autos, bikes: Indian-road vocabulary
            except Exception as e:  # noqa: BLE001
                print(f"[engine] vehicle refine skipped: {e}", flush=True)
    if seg:
        lovaic_engine.get("segment")(rgb, dets)
        name += " + Segment"
    return Result(rgb, dets, name, meta)


def _run(rgb: np.ndarray, mode: str, conf: float, model_key: str | None = None,
         classes: list[str] | None = None, engine: str | None = None, fast: bool = False):
    """Core inference shared by snapshot detection and live streaming.

    `model_key` "seg" → pixel masks. `classes` (class-name substrings, or any
    free text on the LOVAIC engine) restricts what is detected; when omitted the
    per-mode whitelist applies. `engine` = "lovaic" (default) | "yolo".
    Returns (Result, detections, counts, insight).
    """
    keep = classes if classes else MODE_CLASSES.get(mode)
    res: Result | None = None
    if lovaic_engine.resolve(engine) == "lovaic":
        try:
            res = _run_lovaic(rgb, mode, conf, model_key == "seg", classes, keep, fast)
        except Exception as e:  # noqa: BLE001 — never take a vertical down; fall back
            print(f"[engine] LOVAIC failed ({e.__class__.__name__}: {e}) — using YOLO backup", flush=True)
    if res is None:
        res = _run_yolo(rgb, mode, conf, model_key, keep)

    detections: list[dict[str, Any]] = []
    counts: dict[str, int] = {}
    for d in res.dets:
        detections.append({"label": d.label, "confidence": round(d.conf, 3), "bbox": [round(v, 1) for v in d.bbox]})
        counts[d.label] = counts.get(d.label, 0) + 1
    insight = interpret(mode, counts)
    scene = res.meta.get("litter_scene")
    if scene is not None:
        insight.metrics["litter_scene_pct"] = round(100 * scene)
        if scene >= 0.6:
            insight.headline = f"Litter hotspot ({round(100 * scene)}% scene match) - {insight.headline}"
            if insight.severity in ("info", "low", "moderate"):
                insight.severity = "high"
            insight.recommendations = ["Scene AI confirms a dumping / litter spot — raise a cleanup ticket."] + [
                r for r in insight.recommendations if "clean" not in r.lower()]
    return res, detections, counts, insight


_PRIVACY_MATCH = ("person", "man", "woman", "boy", "girl", "face", "head", "people", "worker")


def _apply_privacy(bgr: np.ndarray, res: Result) -> np.ndarray:
    """Privacy-by-design: blur every detected person/face region in-frame.

    Uses pixel masks when LOVAIC Segment is active (precise redaction),
    otherwise the detection box. Raw identities never leave the frame.
    """
    blurred = None
    for d in res.dets:
        if not any(k in d.label.lower() for k in _PRIVACY_MATCH):
            continue
        if d.mask is not None:
            if blurred is None:
                blurred = cv2.GaussianBlur(bgr, (0, 0), 14)
            bgr[d.mask] = blurred[d.mask]
        else:
            x1, y1, x2, y2 = (max(0, int(v)) for v in d.bbox)
            roi = bgr[y1:y2, x1:x2]
            if roi.size:
                bgr[y1:y2, x1:x2] = cv2.GaussianBlur(roi, (0, 0), 14)
    return bgr


# ---------------------------------------------------------------------------
# Gender estimation (best-effort): Haar face detector + Caffe gender net.
# Accurate on clear/close faces; on dense low-res crowds treat as indicative.
# ---------------------------------------------------------------------------
_GENDER_NET = None
_FACE_CASCADE = None
_GENDER_LABELS = ["Male", "Female"]
_GENDER_MEAN = (78.4263377603, 87.7689143744, 114.895847746)


def _gender_models():
    global _GENDER_NET, _FACE_CASCADE
    if _GENDER_NET is None:
        base = os.path.join(os.path.dirname(__file__), "..", "models")
        proto = os.path.join(base, "gender_deploy.prototxt")
        model = os.path.join(base, "gender_net.caffemodel")
        if not (os.path.exists(proto) and os.path.exists(model)):
            return None, None
        _GENDER_NET = cv2.dnn.readNet(model, proto)
        _FACE_CASCADE = cv2.CascadeClassifier(
            cv2.data.haarcascades + "haarcascade_frontalface_default.xml")
    return _GENDER_NET, _FACE_CASCADE


def annotate_gender(bgr: np.ndarray) -> tuple[int, int]:
    """Detect faces, classify gender, draw M/F markers. Returns (male, female)."""
    net, casc = _gender_models()
    if net is None or casc is None:
        return 0, 0
    gray = cv2.cvtColor(bgr, cv2.COLOR_BGR2GRAY)
    faces = casc.detectMultiScale(gray, 1.15, 5, minSize=(24, 24))
    male = female = 0
    for (x, y, w, h) in faces:
        face = bgr[max(0, y):y + h, max(0, x):x + w]
        if face.size == 0:
            continue
        blob = cv2.dnn.blobFromImage(face, 1.0, (227, 227), _GENDER_MEAN, swapRB=False)
        net.setInput(blob)
        g = _GENDER_LABELS[int(net.forward()[0].argmax())]
        col = (255, 140, 0) if g == "Male" else (180, 90, 255)
        cv2.rectangle(bgr, (x, y), (x + w, y + h), col, 1)
        cv2.putText(bgr, g[0], (x, y - 4), cv2.FONT_HERSHEY_SIMPLEX, 0.5, col, 1, cv2.LINE_AA)
        if g == "Male":
            male += 1
        else:
            female += 1
    return male, female


def detect(raw: bytes, mode: str = "general", conf: float = 0.35,
           seg: bool = False, privacy: bool = False,
           classes: list[str] | None = None, gender: bool = False,
           engine: str | None = None) -> dict[str, Any]:
    """Run detection and return annotated image + structured detections + insight.

    seg     → pixel-level instance segmentation (masks, not just boxes)
    privacy → blur detected people/faces in the returned frame
    classes → restrict detection to these classes (free text on the LOVAIC engine)
    engine  → "lovaic" (default) | "yolo" (backup)
    """
    import time

    t0 = time.time()
    rgb = _read_image(raw)
    r, detections, counts, insight = _run(rgb, mode, conf, model_key="seg" if seg else None,
                                          classes=classes, engine=engine)
    annotated = r.plot(boxes=not privacy)  # BGR
    if privacy:
        annotated = _apply_privacy(annotated, r)
    if gender:
        m, f = annotate_gender(annotated)
        if m:
            counts["Male"] = m
        if f:
            counts["Female"] = f
    return {
        "mode": mode,
        "engine": r.engine,
        "latency_ms": int((time.time() - t0) * 1000),
        "annotated_image": _encode_jpeg(annotated),
        "detections": detections,
        "counts": counts,
        "insight": {
            "headline": insight.headline,
            "severity": insight.severity,
            "metrics": insight.metrics,
            "recommendations": insight.recommendations,
        },
    }


_SEV_BGR = {
    "info": (255, 157, 77),
    "low": (161, 224, 34),
    "moderate": (71, 179, 255),
    "high": (76, 138, 255),
    "critical": (114, 92, 255),
}


def _overlay_banner(bgr: np.ndarray, insight: Insight, mode: str, engine: str = "LOVAIC") -> None:
    """Draw a translucent status banner (headline + severity) on a live frame."""
    h, w = bgr.shape[:2]
    color = _SEV_BGR.get(insight.severity, (200, 200, 200))
    bar_h = max(34, int(h * 0.09))
    overlay = bgr.copy()
    cv2.rectangle(overlay, (0, 0), (w, bar_h), (18, 12, 12), -1)
    cv2.addWeighted(overlay, 0.55, bgr, 0.45, 0, bgr)
    cv2.rectangle(bgr, (0, 0), (8, bar_h), color, -1)
    scale = max(0.5, bar_h / 60)
    text = f"{mode.upper()} | {insight.headline}".replace("·", "-").replace("—", "-")
    text = text.encode("ascii", "ignore").decode()
    short = "COMPAT" if engine.startswith("Compatibility") else "LOVAIC"
    tag = f"{short} - {insight.severity.upper()}"
    (tw, _), _ = cv2.getTextSize(tag, cv2.FONT_HERSHEY_SIMPLEX, scale * 0.7, 1)
    # shrink the headline so it never runs under the engine/severity tag
    ts, room = scale, w - tw - 40
    while ts > 0.3 and cv2.getTextSize(text, cv2.FONT_HERSHEY_SIMPLEX, ts, 1)[0][0] > room:
        ts -= 0.05
    cv2.putText(bgr, text, (16, int(bar_h * 0.62)),
                cv2.FONT_HERSHEY_SIMPLEX, ts, (245, 245, 245), 1, cv2.LINE_AA)
    cv2.putText(bgr, tag, (w - tw - 14, int(bar_h * 0.62)),
                cv2.FONT_HERSHEY_SIMPLEX, scale * 0.7, color, 1, cv2.LINE_AA)


def annotate_frame(frame_bgr: np.ndarray, mode: str = "general", conf: float = 0.35,
                   max_w: int = 640, seg: bool = False, privacy: bool = False,
                   classes: list[str] | None = None, gender: bool = False,
                   engine: str | None = None) -> np.ndarray:
    """Annotate a single BGR video frame (boxes/masks + status banner) for streaming."""
    h, w = frame_bgr.shape[:2]
    if w > max_w:
        scale = max_w / w
        frame_bgr = cv2.resize(frame_bgr, (max_w, int(h * scale)))
    rgb = cv2.cvtColor(frame_bgr, cv2.COLOR_BGR2RGB)
    r, _, _, insight = _run(rgb, mode, conf, model_key="seg" if seg else None,
                            classes=classes, engine=engine, fast=True)
    annotated = r.plot(boxes=not privacy)  # BGR
    if privacy:
        annotated = _apply_privacy(annotated, r)
    if gender:
        annotate_gender(annotated)
    _overlay_banner(annotated, insight, mode, r.engine)
    return annotated


# ---------------------------------------------------------------------------
# Footfall: per-feed centroid tracker + line-crossing counter
#
# Each stream owns its OWN tracker + counter instances, so counts never leak
# between cameras on a multi-camera wall (the earlier shared-ByteTrack state
# would have mixed IDs across feeds).
# ---------------------------------------------------------------------------

class SimpleTracker:
    """Tiny greedy centroid tracker — assigns stable IDs frame-to-frame."""

    def __init__(self, dist_frac: float = 0.08, ttl: int = 25):
        self.next_id = 1
        self.objs: dict[int, tuple[float, float, int]] = {}  # id -> (cx, cy, age)
        self.dist_frac = dist_frac
        self.ttl = ttl

    def assign(self, centroids: list[tuple[float, float]], w: int, h: int) -> list[int]:
        max_d = (w + h) / 2 * self.dist_frac
        for oid in list(self.objs):  # age everything
            cx, cy, age = self.objs[oid]
            self.objs[oid] = (cx, cy, age + 1)
        used: set[int] = set()
        ids: list[int] = []
        for cx, cy in centroids:
            best, bd = None, max_d
            for oid, (ox, oy, _) in self.objs.items():
                if oid in used:
                    continue
                d = ((cx - ox) ** 2 + (cy - oy) ** 2) ** 0.5
                if d < bd:
                    bd, best = d, oid
            if best is None:
                best = self.next_id
                self.next_id += 1
            used.add(best)
            self.objs[best] = (cx, cy, 0)
            ids.append(best)
        for oid in list(self.objs):  # prune stale
            if self.objs[oid][2] > self.ttl and oid not in used:
                del self.objs[oid]
        return ids


class LineCounter:
    """Counts tracked objects crossing a virtual line, split IN vs OUT.

    `pos` (0-1) places the line anywhere along the perpendicular axis.
    """

    def __init__(self, orientation: str = "horizontal", pos: float = 0.5):
        self.orientation = orientation  # "horizontal" | "vertical"
        self.pos = min(0.98, max(0.02, pos))
        self.in_count = 0
        self.out_count = 0
        self._side: dict[int, int] = {}

    def update(self, tracks: list[tuple[int, float, float]], w: int, h: int) -> None:
        line = h * self.pos if self.orientation == "horizontal" else w * self.pos
        for tid, cx, cy in tracks:
            pos = cy if self.orientation == "horizontal" else cx
            side = 1 if pos >= line else -1
            prev = self._side.get(tid)
            if prev is not None and prev != side:
                if side == 1:
                    self.in_count += 1
                else:
                    self.out_count += 1
            self._side[tid] = side


def person_count(counts: dict[str, int]) -> int:
    return _match_count(counts, PERSON_MATCH)


def stampede_metrics(persons: int) -> dict[str, Any]:
    """Crowd-density → stampede-risk proxy (0-100). Honest heuristic on person
    count in the frame; not a validated predictor, but a useful density signal."""
    score = min(100, round(persons / 40 * 100))
    level = ("critical" if score >= 75 else "high" if score >= 50
             else "moderate" if score >= 25 else "low")
    return {"persons": persons, "risk_score": score, "risk_level": level}


def annotate_tracked(frame_bgr: np.ndarray, mode: str, counter: LineCounter,
                     tracker: SimpleTracker, conf: float = 0.35,
                     max_w: int = 640, privacy: bool = False,
                     classes: list[str] | None = None, gender: bool = False,
                     engine: str | None = None
                     ) -> tuple[np.ndarray, dict[str, int], list[tuple[float, float]]]:
    """Annotate a frame with boxes + crossing line + IN/OUT tally.

    Returns (annotated_bgr, class_counts, normalized_centroids). Uses the feed's
    own tracker so counting is isolated per camera. `privacy` blurs people.
    `classes` restricts detection to given class-name substrings.
    """
    h0, w0 = frame_bgr.shape[:2]
    if w0 > max_w:
        s = max_w / w0
        frame_bgr = cv2.resize(frame_bgr, (max_w, int(h0 * s)))
    rgb = cv2.cvtColor(frame_bgr, cv2.COLOR_BGR2RGB)
    r, _, counts, insight = _run(rgb, mode, conf, classes=classes, engine=engine, fast=True)

    centroids: list[tuple[float, float]] = []
    for d in r.dets:
        x1, y1, x2, y2 = d.bbox
        centroids.append(((x1 + x2) / 2, (y1 + y2) / 2))

    annotated = r.plot(boxes=not privacy)
    if privacy:
        annotated = _apply_privacy(annotated, r)
    h, w = annotated.shape[:2]
    ids = tracker.assign(centroids, w, h)
    counter.update([(i, cx, cy) for i, (cx, cy) in zip(ids, centroids)], w, h)

    if counter.orientation == "horizontal":
        ly = int(h * counter.pos)
        cv2.line(annotated, (0, ly), (w, ly), (108, 99, 255), 2)
    else:
        lx = int(w * counter.pos)
        cv2.line(annotated, (lx, 0), (lx, h), (108, 99, 255), 2)

    _overlay_banner(annotated, insight, mode, r.engine)

    label = f"IN {counter.in_count}   OUT {counter.out_count}   NET {counter.in_count - counter.out_count}"
    (tw, th), _ = cv2.getTextSize(label, cv2.FONT_HERSHEY_SIMPLEX, 0.6, 2)
    cv2.rectangle(annotated, (8, h - th - 18), (8 + tw + 16, h - 6), (18, 12, 12), -1)
    cv2.putText(annotated, label, (16, h - 14), cv2.FONT_HERSHEY_SIMPLEX, 0.6,
                (34, 224, 161), 2, cv2.LINE_AA)

    if gender:
        gm, gf = annotate_gender(annotated)
        if gm:
            counts["Male"] = gm
        if gf:
            counts["Female"] = gf

    # stampede-risk chip (bottom-right)
    sm = stampede_metrics(person_count(counts))
    rc = {"low": (161, 224, 34), "moderate": (71, 179, 255),
          "high": (76, 138, 255), "critical": (114, 92, 255)}[sm["risk_level"]]
    rlabel = f"CROWD {sm['persons']} - RISK {sm['risk_score']}"
    (rw, rh), _ = cv2.getTextSize(rlabel, cv2.FONT_HERSHEY_SIMPLEX, 0.55, 2)
    cv2.rectangle(annotated, (w - rw - 18, h - rh - 18), (w - 4, h - 6), (18, 12, 12), -1)
    cv2.putText(annotated, rlabel, (w - rw - 12, h - 14), cv2.FONT_HERSHEY_SIMPLEX,
                0.55, rc, 2, cv2.LINE_AA)

    # normalized centroids for the heatmap accumulator
    cents = [(cx / w, cy / h) for cx, cy in centroids]
    return annotated, counts, cents


# ---------------------------------------------------------------------------
# LOVAIC Ground (type anything) + engine comparison — showcase endpoints
# ---------------------------------------------------------------------------

def ground(raw: bytes, prompts: list[str], conf: float = 0.3, seg: bool = False,
           privacy: bool = False) -> dict[str, Any]:
    """Open-vocabulary detection: find whatever the user typed, zero training."""
    import time

    t0 = time.time()
    rgb = _read_image(raw)
    dets, _meta = lovaic_engine.ground_pipeline(rgb, {p: conf for p in prompts})
    name = "LOVAIC Ground"
    if seg:
        lovaic_engine.get("segment")(rgb, dets)
        name += " + Segment"
    res = Result(rgb, dets, name)
    annotated = res.plot(boxes=not privacy)
    if privacy:
        annotated = _apply_privacy(annotated, res)
    counts: dict[str, int] = {}
    for d in dets:
        counts[d.label] = counts.get(d.label, 0) + 1
    asked = [p.strip().lower() for p in prompts if p.strip()]
    return {
        "engine": name,
        "prompts": asked,
        "found": {p: counts.get(p, 0) for p in asked},
        "counts": counts,
        "detections": [{"label": d.label, "confidence": round(d.conf, 3),
                        "bbox": [round(v, 1) for v in d.bbox]} for d in dets],
        "annotated_image": _encode_jpeg(annotated),
        "latency_ms": int((time.time() - t0) * 1000),
    }


def compare(raw: bytes, mode: str = "general", conf: float = 0.35) -> dict[str, Any]:
    """Same image through LOVAIC and the YOLO backup — for client-facing comparisons."""
    import time

    rgb = _read_image(raw)
    out: dict[str, Any] = {"mode": mode}
    for eng in ("lovaic", "yolo"):
        t0 = time.time()
        r, detections, counts, insight = _run(rgb, mode, conf, engine=eng)
        out[eng] = {
            "engine": r.engine,
            "latency_ms": int((time.time() - t0) * 1000),
            "objects": len(detections),
            "counts": counts,
            "headline": insight.headline,
            "annotated_image": _encode_jpeg(r.plot()),
        }
    return out
