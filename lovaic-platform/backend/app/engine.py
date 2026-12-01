"""
LOVAIC Engine — the licence-clean model family behind every LOVAIC module.

    LOVAIC Detect   D-FINE-N (Apache-2.0) on ONNX Runtime · 80 COCO classes, real-time on CPU
    LOVAIC Segment  LRASPP-MobileNetV3 (BSD-3) on ONNX Runtime · pixel masks fused with Detect boxes
    LOVAIC Ground   OmDet-Turbo (Apache-2.0) · open-vocabulary: detects anything you can type
    YOLO (backup)   Ultralytics YOLOv8 (AGPL-3.0) · kept in vision.py, used only on explicit request

The engine is picked per request (`engine="yolo"`) or globally (LOVAIC_ENGINE=yolo);
LOVAIC is the default. Everything returns the same `Result`, so the vertical
logic, privacy redaction, tracking and drawing never care which engine ran.

ONNX weights are produced by tools/export_engine.py (the Docker build runs it).
"""
from __future__ import annotations

import json
import os
import threading
import time
import zlib
from dataclasses import dataclass, field
from typing import Any

import cv2
import numpy as np

ENGINE_DIR = os.getenv("LOVAIC_ENGINE_DIR", os.path.join(os.path.dirname(__file__), "..", "models", "engine"))
DEFAULT_ENGINE = os.getenv("LOVAIC_ENGINE", "lovaic").strip().lower()
GROUND_REPO = os.getenv("LOVAIC_GROUND_REPO", "omlab/omdet-turbo-swin-tiny-hf")
THREADS = int(os.getenv("LOVAIC_THREADS", str(min(4, os.cpu_count() or 2))))

ENGINES = ("lovaic", "yolo")


def resolve(engine: str | None) -> str:
    e = (engine or DEFAULT_ENGINE or "lovaic").strip().lower()
    e = {"compat": "yolo", "compatibility": "yolo"}.get(e, e)   # public name → internal id
    return e if e in ENGINES else "lovaic"


# ---------------------------------------------------------------------------
# Common result type
# ---------------------------------------------------------------------------

@dataclass
class Det:
    label: str
    conf: float
    bbox: list[float]                 # x1, y1, x2, y2 (pixels)
    mask: np.ndarray | None = None    # HxW bool, same size as the image


def _color(label: str) -> tuple[int, int, int]:
    """Stable, saturated BGR colour per label."""
    h = zlib.crc32(label.lower().encode()) % 180
    hsv = np.uint8([[[h, 200, 255]]])
    b, g, r = cv2.cvtColor(hsv, cv2.COLOR_HSV2BGR)[0, 0]
    return int(b), int(g), int(r)


@dataclass
class Result:
    image: np.ndarray                 # RGB
    dets: list[Det] = field(default_factory=list)
    engine: str = "LOVAIC Detect"
    meta: dict[str, Any] = field(default_factory=dict)   # e.g. scene-level scores

    @property
    def has_masks(self) -> bool:
        return any(d.mask is not None for d in self.dets)

    def plot(self, boxes: bool = True) -> np.ndarray:
        """Annotated BGR frame: translucent masks + labelled boxes."""
        bgr = cv2.cvtColor(self.image, cv2.COLOR_RGB2BGR)
        h, w = bgr.shape[:2]
        if self.has_masks:
            layer = bgr.copy()
            for d in self.dets:
                if d.mask is not None:
                    layer[d.mask] = _color(d.label)
            bgr = cv2.addWeighted(layer, 0.45, bgr, 0.55, 0)
        if not boxes:
            return bgr
        th = max(1, round((w + h) / 900))
        fs = max(0.4, (w + h) / 2400)
        for d in self.dets:
            c = _color(d.label)
            x1, y1, x2, y2 = (int(v) for v in d.bbox)
            cv2.rectangle(bgr, (x1, y1), (x2, y2), c, th, cv2.LINE_AA)
            tag = f"{d.label} {d.conf:.2f}"
            (tw, tht), _ = cv2.getTextSize(tag, cv2.FONT_HERSHEY_SIMPLEX, fs, 1)
            ty = y1 - 4 if y1 - tht - 8 > 0 else y1 + tht + 6
            cv2.rectangle(bgr, (x1, ty - tht - 4), (x1 + tw + 6, ty + 3), c, -1)
            lum = 0.114 * c[0] + 0.587 * c[1] + 0.299 * c[2]
            ink = (20, 20, 20) if lum > 150 else (255, 255, 255)
            cv2.putText(bgr, tag, (x1 + 3, ty), cv2.FONT_HERSHEY_SIMPLEX, fs, ink, 1, cv2.LINE_AA)
        return bgr


def _nms(dets: list[Det], iou: float) -> list[Det]:
    """Class-wise NMS (DETR models rarely need it; this just removes stray duplicates)."""
    out: list[Det] = []
    by: dict[str, list[Det]] = {}
    for d in dets:
        by.setdefault(d.label, []).append(d)
    for group in by.values():
        rects = [[d.bbox[0], d.bbox[1], d.bbox[2] - d.bbox[0], d.bbox[3] - d.bbox[1]] for d in group]
        keep = cv2.dnn.NMSBoxes(rects, [d.conf for d in group], 0.0, iou)
        kept = sorted((group[int(i)] for i in np.array(keep).reshape(-1)), key=lambda d: -d.conf)
        # a weak box lying almost entirely inside a much stronger box of the same
        # class is the same object detected twice (e.g. a person's torso)
        final: list[Det] = []
        for d in kept:
            a = max(1e-6, (d.bbox[2] - d.bbox[0]) * (d.bbox[3] - d.bbox[1]))
            dup = False
            for k in final:
                ix = max(0.0, min(d.bbox[2], k.bbox[2]) - max(d.bbox[0], k.bbox[0]))
                iy = max(0.0, min(d.bbox[3], k.bbox[3]) - max(d.bbox[1], k.bbox[1]))
                if ix * iy / a >= 0.85 and d.conf < 0.75 * k.conf:
                    dup = True
                    break
            if not dup:
                final.append(d)
        out += final
    return sorted(out, key=lambda d: -d.conf)


def _session(path: str):
    import onnxruntime as ort

    so = ort.SessionOptions()
    so.intra_op_num_threads = THREADS
    so.graph_optimization_level = ort.GraphOptimizationLevel.ORT_ENABLE_ALL
    return ort.InferenceSession(path, so, providers=["CPUExecutionProvider"])


# ---------------------------------------------------------------------------
# LOVAIC Detect — D-FINE-N (ONNX)
# ---------------------------------------------------------------------------

class _Detect:
    def __init__(self) -> None:
        path = os.path.join(ENGINE_DIR, "lovaic_detect.onnx")
        with open(path.replace(".onnx", ".json")) as f:
            self.meta = json.load(f)
        self.labels: list[str] = self.meta["labels"]
        self.size = int(self.meta.get("input", 640))
        self.sess = _session(path)

    def class_ids(self, keep: list[str] | None) -> list[int] | None:
        if not keep:
            return None
        return [i for i, n in enumerate(self.labels) if any(k in n.lower() for k in keep)]

    def __call__(self, rgb: np.ndarray, conf: float, ids: list[int] | None = None) -> list[Det]:
        h, w = rgb.shape[:2]
        s = self.size
        interp = cv2.INTER_AREA if max(h, w) > s else cv2.INTER_LINEAR
        x = cv2.resize(rgb, (s, s), interpolation=interp).astype(np.float32) / 255.0
        logits, boxes = self.sess.run(None, {"pixel_values": x.transpose(2, 0, 1)[None]})
        p = 1.0 / (1.0 + np.exp(-logits[0]))          # (queries, classes)
        # Decide each query's class over ALL 80 classes first, then filter. Zeroing
        # disallowed classes before argmax would turn a "cow 0.9 / person 0.4"
        # query into a person — animals counted as people.
        cls = p.argmax(1)                              # one class per query
        sc = p[np.arange(len(p)), cls]
        keep = sc >= conf
        if ids is not None:
            keep &= np.isin(cls, ids)
        sel = np.where(keep)[0]
        out: list[Det] = []
        for q in sel:
            cx, cy, bw, bh = boxes[0][q]
            x1, y1 = max(0.0, (cx - bw / 2) * w), max(0.0, (cy - bh / 2) * h)
            x2, y2 = min(float(w), (cx + bw / 2) * w), min(float(h), (cy + bh / 2) * h)
            if x2 - x1 < 2 or y2 - y1 < 2:
                continue
            out.append(Det(self.labels[int(cls[q])], float(sc[q]), [float(x1), float(y1), float(x2), float(y2)]))
        return _nms(out, 0.7)


# ---------------------------------------------------------------------------
# LOVAIC Segment — semantic pixels (LRASPP, ONNX) ∩ instance boxes
# ---------------------------------------------------------------------------

# COCO / free-text label → Pascal-VOC class index of the segmenter
_VOC = {"person": 15, "man": 15, "woman": 15, "worker": 15, "people": 15, "bicycle": 2, "car": 7,
        "truck": 7, "motorcycle": 14, "motorbike": 14, "airplane": 1, "bus": 6, "train": 19, "boat": 4,
        "bird": 3, "cat": 8, "dog": 12, "horse": 13, "sheep": 17, "cow": 10, "cattle": 10, "bottle": 5,
        "chair": 9, "couch": 18, "sofa": 18, "potted plant": 16, "dining table": 11, "tv": 20}


def _voc_id(label: str) -> int | None:
    low = label.lower()
    if low in _VOC:
        return _VOC[low]
    for k, v in _VOC.items():
        if k in low.split() or (" " in k and k in low):
            return v
    return None


class _Segment:
    def __init__(self) -> None:
        path = os.path.join(ENGINE_DIR, "lovaic_segment.onnx")
        with open(path.replace(".onnx", ".json")) as f:
            self.meta = json.load(f)
        self.mean = np.array(self.meta["mean"], dtype=np.float32)
        self.std = np.array(self.meta["std"], dtype=np.float32)
        self.sess = _session(path)

    def __call__(self, rgb: np.ndarray, dets: list[Det], long_side: int = 512) -> None:
        """Attach a pixel mask to every detection the segmenter understands (in place)."""
        if not any(_voc_id(d.label) is not None for d in dets):
            return
        h, w = rgb.shape[:2]
        sc = long_side / max(h, w)
        sw, sh = max(32, int(round(w * sc / 32)) * 32), max(32, int(round(h * sc / 32)) * 32)
        x = (cv2.resize(rgb, (sw, sh), interpolation=cv2.INTER_AREA).astype(np.float32) / 255.0 - self.mean) / self.std
        out = self.sess.run(None, {"x": x.transpose(2, 0, 1)[None].astype(np.float32)})[0][0]
        cls = cv2.resize(out.argmax(0).astype(np.uint8), (w, h), interpolation=cv2.INTER_NEAREST)
        for d in dets:
            v = _voc_id(d.label)
            if v is None:
                continue
            x1, y1, x2, y2 = (int(round(t)) for t in d.bbox)
            m = np.zeros((h, w), dtype=bool)
            m[y1:y2, x1:x2] = cls[y1:y2, x1:x2] == v
            # too little of the box agrees → the box itself is the honest answer
            if m.sum() >= 0.12 * max(1, (x2 - x1) * (y2 - y1)):
                d.mask = m


# ---------------------------------------------------------------------------
# LOVAIC Ground — open-vocabulary detection (OmDet-Turbo)
# ---------------------------------------------------------------------------

class _Ground:
    def __init__(self) -> None:
        import torch
        from transformers import AutoProcessor, OmDetTurboForObjectDetection

        self.torch = torch
        self.proc = AutoProcessor.from_pretrained(GROUND_REPO)
        self.model = OmDetTurboForObjectDetection.from_pretrained(GROUND_REPO).eval()
        self.lock = threading.Lock()   # the model keeps a text-embedding cache

    def __call__(self, rgb: np.ndarray, prompts: list[str], conf: float = 0.3,
                 thresholds: dict[str, float] | None = None) -> list[Det]:
        from PIL import Image

        prompts = [p for p in dict.fromkeys(p.strip().lower()[:48] for p in prompts) if p][:24]
        if not prompts:
            return []
        thresholds = thresholds or {}
        lo = min([conf] + [thresholds.get(p, conf) for p in prompts])
        h, w = rgb.shape[:2]
        im = Image.fromarray(rgb)
        with self.lock, self.torch.no_grad():
            inp = self.proc(im, text=prompts, return_tensors="pt")
            o = self.model(**inp)
            r = self.proc.post_process_grounded_object_detection(
                o, text_labels=[prompts], target_sizes=[(h, w)], threshold=lo, nms_threshold=0.5)[0]
        labels = r.get("text_labels") or r.get("classes") or []
        out: list[Det] = []
        for lab, s, b in zip(labels, r["scores"].tolist(), r["boxes"].tolist()):
            if s < thresholds.get(lab, conf):
                continue
            x1, y1, x2, y2 = b
            out.append(Det(str(lab), float(s), [max(0.0, x1), max(0.0, y1), min(float(w), x2), min(float(h), y2)]))
        return _nms(out, 0.6)


# ---------------------------------------------------------------------------
# Scene check — whole-image verification with the general CLIP model that
# Fasal Rakshak already keeps in memory (no extra weights).
# ---------------------------------------------------------------------------

_SCENE_TXT: dict[tuple[str, ...], Any] = {}


def scene_prob(rgb: np.ndarray, pos: list[str], neg: list[str]) -> float:
    """P(image matches any `pos` description rather than any `neg` one)."""
    import torch
    from PIL import Image

    from app import agri

    M = agri._load()
    proc, model = M["proc"], M["model"]
    key = tuple(pos + ["||"] + neg)
    if key not in _SCENE_TXT:
        with torch.no_grad():
            e = model.get_text_features(**proc(text=pos + neg, return_tensors="pt", padding=True))
        _SCENE_TXT[key] = e / e.norm(dim=-1, keepdim=True)
    with torch.no_grad():
        i = model.get_image_features(**proc(images=Image.fromarray(rgb), return_tensors="pt"))
    i = i / i.norm(dim=-1, keepdim=True)
    p = (model.logit_scale.exp() * i @ _SCENE_TXT[key].T).softmax(-1)[0]
    return float(p[: len(pos)].sum())


def clip_verify(rgb: np.ndarray, dets: list[Det], positive: str, negatives: list[str]) -> list[float]:
    """Second opinion per box: P(crop is `positive` rather than any negative)."""
    if not dets:
        return []
    import torch
    from PIL import Image

    from app import agri

    M = agri._load()
    proc, model = M["proc"], M["model"]
    key = tuple([positive, "||"] + negatives)
    if key not in _SCENE_TXT:
        texts = [f"a photo of a {positive}"] + [f"a photo of {n}" for n in negatives]
        with torch.no_grad():
            e = model.get_text_features(**proc(text=texts, return_tensors="pt", padding=True))
        _SCENE_TXT[key] = e / e.norm(dim=-1, keepdim=True)
    h, w = rgb.shape[:2]
    crops = []
    for d in dets:
        x1, y1, x2, y2 = d.bbox
        px, py = (x2 - x1) * 0.15, (y2 - y1) * 0.15
        crop = rgb[int(max(0, y1 - py)):int(min(h, y2 + py)), int(max(0, x1 - px)):int(min(w, x2 + px))]
        crops.append(Image.fromarray(crop if crop.size else rgb))
    with torch.no_grad():
        i = model.get_image_features(**proc(images=crops, return_tensors="pt"))
    i = i / i.norm(dim=-1, keepdim=True)
    return [float(v) for v in (model.logit_scale.exp() * i @ _SCENE_TXT[key].T).softmax(-1)[:, 0]]


VEHICLE_TYPES = ["car", "taxi", "truck", "bus", "auto rickshaw", "motorcycle", "bicycle"]
# auto-rickshaw is the label CLIP over-uses (yellow taxis, vans) → demand more certainty
_VEHICLE_MIN = {"auto rickshaw": 0.75}
_VEHICLE_SRC = {"car", "truck", "bus", "motorcycle", "bicycle"}


def refine_vehicles(rgb: np.ndarray, dets: list[Det], min_p: float = 0.45) -> None:
    """Indian-road vocabulary: COCO has no auto-rickshaw, so the detector calls
    autos 'truck'/'car'. CLIP re-labels each vehicle box (in place)."""
    vs = [d for d in dets if d.label in _VEHICLE_SRC]
    if not vs:
        return
    import torch
    from PIL import Image

    from app import agri

    M = agri._load()
    proc, model = M["proc"], M["model"]
    key = ("vehicles",)
    if key not in _SCENE_TXT:
        with torch.no_grad():
            e = model.get_text_features(**proc(text=[f"a photo of a {v}" for v in VEHICLE_TYPES],
                                               return_tensors="pt", padding=True))
        _SCENE_TXT[key] = e / e.norm(dim=-1, keepdim=True)
    h, w = rgb.shape[:2]
    crops = []
    for d in vs:
        x1, y1, x2, y2 = (int(v) for v in d.bbox)
        c = rgb[max(0, y1):min(h, y2), max(0, x1):min(w, x2)]
        crops.append(Image.fromarray(c if c.size else rgb))
    with torch.no_grad():
        i = model.get_image_features(**proc(images=crops, return_tensors="pt"))
    i = i / i.norm(dim=-1, keepdim=True)
    p = (model.logit_scale.exp() * i @ _SCENE_TXT[key].T).softmax(-1)
    for d, row in zip(vs, p):
        k = int(row.argmax())
        if float(row[k]) >= _VEHICLE_MIN.get(VEHICLE_TYPES[k], min_p):
            d.label = VEHICLE_TYPES[k]


# ---------------------------------------------------------------------------
# LOVAIC Ground pipeline — open vocabulary made dependable
#
#   1. Known objects (the 80 COCO names: person, cow, bus…) go to LOVAIC Detect,
#      which tells people from animals; only the rest goes to open-vocab Ground.
#   2. Head/body gear (helmet, mask, vest…) only counts when it sits on a person.
#   3. Plastic/litter: whole-image litter-scene check; on a real litter scene the
#      image is also searched in overlapping tiles (more small items found).
#   4. Every gear / plastic box gets a CLIP second opinion against look-alikes
#      (cap vs helmet, cloth/rocks/dust vs plastic bag).
# ---------------------------------------------------------------------------

HEAD_GEAR = ("helmet", "hard hat", "hardhat", "hairnet", "hair net", "chef hat", "face mask", "mask",
             "respirator", "goggles")
BODY_GEAR = ("safety vest", "vest", "apron", "reflective jacket")
PLASTIC = ("plastic", "bottle", "wrapper", "tin can", "litter", "trash", "garbage", "waste")

LITTER_POS = ["a photo of garbage and litter dumped on the ground", "a pile of rubbish and plastic waste",
              "a dirty street with trash", "plastic waste in a drain"]
LITTER_NEG = ["a clean street", "a clean indoor room", "people standing in a clean place", "a kitchen",
              "workers at a construction site", "a field with plants"]

# ("hard hat" vs caps/hair separates far better than "helmet" — tuned on site photos)
_NEG_HELMET = ["a cap", "a baseball cap", "a beret", "hair", "a head scarf", "a turban"]
_NEG_PLASTIC = ["rocks and dust", "a person's clothes", "a wall", "bare ground", "a piece of cloth", "food",
                "a tree", "a person"]
_NEG_VEST = ["a shirt", "a t-shirt", "a jacket", "a person's back"]
_NEG_MASK = ["a face without a mask", "a beard", "a scarf", "a person's face"]


def _family(label: str) -> str | None:
    low = label.lower()
    if any(k in low for k in ("helmet", "hard hat", "hardhat")):
        return "helmet"
    if any(k in low for k in ("mask", "respirator")):
        return "mask"
    if any(k in low for k in BODY_GEAR):
        return "vest"
    if any(k in low for k in PLASTIC):
        return "plastic"
    return None


_NEG = {"helmet": _NEG_HELMET, "plastic": _NEG_PLASTIC, "vest": _NEG_VEST, "mask": _NEG_MASK}
# what CLIP is asked to confirm per family (None → the prompt text itself)
_POS = {"helmet": "hard hat", "vest": "high-visibility safety vest", "mask": "face mask", "plastic": None}


def _on_person(d: Det, persons: list[Det], region: str) -> int | None:
    """Index of the person this gear box belongs to (head or torso region), else None."""
    gx, gy = (d.bbox[0] + d.bbox[2]) / 2, (d.bbox[1] + d.bbox[3]) / 2
    garea = (d.bbox[2] - d.bbox[0]) * (d.bbox[3] - d.bbox[1])
    best, best_d = None, 1e9
    for i, p in enumerate(persons):
        x1, y1, x2, y2 = p.bbox
        pw, ph = x2 - x1, y2 - y1
        if garea > 0.6 * pw * ph or not (x1 - 0.1 * pw <= gx <= x2 + 0.1 * pw):
            continue
        lo, hi = (y1 - 0.15 * ph, y1 + 0.4 * ph) if region == "head" else (y1 + 0.12 * ph, y1 + 0.8 * ph)
        if lo <= gy <= hi:
            dist = abs(gx - (x1 + x2) / 2)
            if dist < best_d:
                best, best_d = i, dist
    return best


def _tiled_ground(rgb: np.ndarray, prompts: list[str], conf: float, thresholds: dict[str, float]) -> list[Det]:
    g = get("ground")
    h, w = rgb.shape[:2]
    out = list(g(rgb, prompts, conf=conf, thresholds=thresholds))
    # litter lies on the ground → zoom into the lower half (2 overlapping tiles):
    # most of the recall gain of a full 2x2 grid at half the cost
    th, tw = int(h * 0.6), int(w * 0.6)
    y0 = h - th
    for x0 in (0, w - tw):
        for d in g(rgb[y0:y0 + th, x0:x0 + tw], prompts, conf=conf, thresholds=thresholds):
            d.bbox = [d.bbox[0] + x0, d.bbox[1] + y0, d.bbox[2] + x0, d.bbox[3] + y0]
            out.append(d)
    return _nms(out, 0.5)


def ground_pipeline(rgb: np.ndarray, prompts: dict[str, float], fast: bool = False) -> tuple[list[Det], dict[str, Any]]:
    """Open-vocabulary detection with LOVAIC's accuracy safeguards.

    `prompts` maps each thing to find → its minimum confidence. `fast` (live video)
    skips tiling. Returns (detections, meta) — meta carries scene scores.
    """
    det = get("detect")
    prompts = {k.strip().lower(): v for k, v in prompts.items() if k.strip()}
    known = {k: v for k, v in prompts.items() if k in det.labels}
    open_ = {k: v for k, v in prompts.items() if k not in known}
    meta: dict[str, Any] = {}
    out: list[Det] = []

    # 1. known objects → LOVAIC Detect (one pass, per-label thresholds)
    persons: list[Det] | None = None
    if known:
        ids = [det.labels.index(k) for k in known]
        found = det(rgb, min(known.values()), ids)
        out += [d for d in found if d.conf >= known[d.label]]
        if "person" in known:
            persons = [d for d in out if d.label == "person"]

    if open_:
        fams = {k: _family(k) for k in open_}
        # 3. litter-scene check for plastic-type prompts
        if any(f == "plastic" for f in fams.values()):
            try:
                s = scene_prob(rgb, LITTER_POS, LITTER_NEG)
                meta["litter_scene"] = s
                for k, f in fams.items():
                    if f == "plastic":
                        open_[k] = 0.3 if s >= 0.6 else (max(open_[k], 0.55) if s < 0.4 else open_[k])
            except Exception as e:  # noqa: BLE001
                print(f"[engine] scene check skipped: {e}", flush=True)
        lo = min(open_.values())
        if not fast and meta.get("litter_scene", 0) >= 0.6:
            found = _tiled_ground(rgb, list(open_), lo, open_)
        else:
            found = get("ground")(rgb, list(open_), conf=lo, thresholds=open_)

        # 2. gear must be worn by a person
        if any(f in ("helmet", "mask", "vest") for f in fams.values()):
            if persons is None:
                persons = det(rgb, 0.35, [det.labels.index("person")])
            taken: set[tuple[str, int]] = set()
            kept = []
            for d in sorted(found, key=lambda x: -x.conf):
                f = fams.get(d.label)
                if f in ("helmet", "mask", "vest"):
                    i = _on_person(d, persons, "torso" if f == "vest" else "head")
                    if i is None or (d.label, i) in taken:
                        continue
                    taken.add((d.label, i))
                kept.append(d)
            found = kept

        # 4. CLIP second opinion for gear + plastic
        verified: list[Det] = []
        for lab in {d.label for d in found}:
            group = [d for d in found if d.label == lab]
            f = fams.get(lab)
            if f in _NEG:
                try:
                    probs = clip_verify(rgb, group, _POS[f] or lab, _NEG[f])
                    group = [d for d, pr in zip(group, probs) if pr >= 0.45]
                except Exception as e:  # noqa: BLE001
                    print(f"[engine] verify skipped: {e}", flush=True)
            verified += group
        out += verified
    return sorted(out, key=lambda d: -d.conf), meta


# ---------------------------------------------------------------------------
# Lazy singletons + catalogue
# ---------------------------------------------------------------------------

_INST: dict[str, Any] = {}
_ERR: dict[str, str] = {}
_LOCK = threading.Lock()
_FACTORY = {"detect": _Detect, "segment": _Segment, "ground": _Ground}


def get(name: str):
    """Load a LOVAIC model on first use (thread-safe); raises if unavailable."""
    if name in _INST:
        return _INST[name]
    with _LOCK:
        if name not in _INST:
            t = time.time()
            try:
                try:
                    _INST[name] = _FACTORY[name]()
                except ImportError:   # concurrent first import of transformers — retry once
                    time.sleep(1.0)
                    _INST[name] = _FACTORY[name]()
                _ERR.pop(name, None)
                print(f"[engine] LOVAIC {name} ready in {time.time() - t:.1f}s", flush=True)
            except Exception as e:  # noqa: BLE001
                _ERR[name] = f"{e.__class__.__name__}: {e}"
                print(f"[engine] LOVAIC {name} unavailable — {_ERR[name]}", flush=True)
                raise
    return _INST[name]


def available(name: str) -> bool:
    try:
        get(name)
        return True
    except Exception:  # noqa: BLE001
        return False


def warmup(ground: bool = True) -> None:
    def _w():
        blank = np.zeros((480, 640, 3), dtype=np.uint8)
        for n in ("detect", "segment") + (("ground",) if ground else ()):
            try:
                m = get(n)
                if n == "detect":
                    m(blank, 0.5)
                elif n == "segment":
                    m(blank, [Det("person", 1.0, [0, 0, 64, 64])])
                else:
                    m(blank, ["person"])
            except Exception:  # noqa: BLE001
                pass
    threading.Thread(target=_w, daemon=True).start()


MODELS = [
    {"id": "detect", "name": "LOVAIC Detect", "task": "Real-time object detection · 80 classes",
     "base": "D-FINE-N (ustc-community/dfine-nano-coco)", "license": "Apache-2.0", "runtime": "ONNX Runtime",
     "speed": "~0.1 s / frame on 2 vCPU", "use": "Live CCTV: people, vehicles, crowd, queue, traffic"},
    {"id": "segment", "name": "LOVAIC Segment", "task": "Pixel masks for people, vehicles, animals, bottles",
     "base": "LRASPP-MobileNetV3 + Detect boxes", "license": "BSD-3-Clause", "runtime": "ONNX Runtime",
     "speed": "+0.05 s", "use": "Privacy redaction, exact area / occupancy"},
    {"id": "ground", "name": "LOVAIC Ground", "task": "Open-vocabulary: find anything you can type",
     "base": "OmDet-Turbo (omlab/omdet-turbo-swin-tiny-hf)", "license": "Apache-2.0", "runtime": "PyTorch",
     "speed": "~1 s / image", "use": "PPE, plastic & litter, new client use-cases with zero training"},
    {"id": "slm", "name": "LOVAIC SLM", "task": "Scene reasoning & Q&A in plain language",
     "base": "SmolVLM (HuggingFaceTB)", "license": "Apache-2.0", "runtime": "PyTorch",
     "speed": "seconds (Lite) · GPU for Pro", "use": "Explain a scene, answer questions, write the incident note"},
]


def catalogue() -> dict[str, Any]:
    models = []
    for m in MODELS:
        st = "ready" if m["id"] in _INST else ("error" if m["id"] in _ERR else "on demand")
        models.append({**m, "status": st})
    return {
        "default": resolve(None),
        "engines": [
            {"id": "lovaic", "name": "LOVAIC Engine", "license": "Apache-2.0 / BSD-3 (commercial-safe)"},
            {"id": "yolo", "name": "Compatibility engine", "license": "third-party, restrictive licence — only on client request"},
        ],
        "models": models,
    }
