"""Silicosis Screening & Prevention — LOVAIC Government module (Rajasthan).

Silicosis is an incurable lung disease caused by breathing respirable crystalline
silica — the dust from sandstone mining, stone cutting/carving and crushers. It is
diagnosed by combining several methods, so this module does the same:

  1. Occupational exposure history   → exposure score
  2. Symptom questionnaire           → symptom score (+ TB red flags)
  3. Chest X-ray (PA)                → AI pre-read:
        • BiomedCLIP (Microsoft, PubMed-trained) zero-shot pattern classification:
          normal / simple silicosis / PMF / tuberculosis / other
        • torchxrayvision DenseNet-121 (trained on ~8 public CXR datasets): 18
          supporting radiological findings (nodule, fibrosis, mass, …)
        • Grad-CAM heatmap + zone map (upper-zone predominance is typical)
  4. Spirometry (optional values)     → functional impairment pattern
  5. TB co-screening rule            → sputum CBNAAT/TrueNat referral
  6. Worksite surveillance (prevention) → camera AI: dust plume + respirator use

DEMO HONESTY: neither model was trained on certified silicosis X-rays. This is a
screening/triage aid for the pitch; production needs fine-tuning on Pneumoconiosis
Board-certified, ILO-read films and a clinical validation study (SaMD).
"""
from __future__ import annotations

import base64
import io
import json
import math
import os
import random
import threading
import time
import uuid
from datetime import datetime, timedelta
from typing import Any

import numpy as np
from PIL import Image

BIOMEDCLIP_ID = os.getenv(
    "LOVAIC_SILICOSIS_CLIP", "hf-hub:microsoft/BiomedCLIP-PubMedBERT_256-vit_base_patch16_224")
XRV_WEIGHTS = "densenet121-res224-all"

STORE = os.path.join(os.path.dirname(os.path.dirname(__file__)), "storage", "silicosis")

# --------------------------------------------------------------------------- #
# Knowledge base
# --------------------------------------------------------------------------- #
CLASSES: dict[str, dict[str, Any]] = {
    "normal": {
        "en": "No silicosis pattern", "hi": "सामान्य फेफड़े",
        "prompts": ["a normal chest X-ray", "chest radiograph with clear lungs and no abnormality",
                    "normal posteroanterior chest radiograph"],
    },
    "silicosis_simple": {
        "en": "Simple silicosis pattern", "hi": "साधारण सिलिकोसिस के लक्षण",
        "prompts": ["chest X-ray showing silicosis with multiple small rounded nodules in the upper lobes",
                    "simple silicosis chest radiograph with diffuse micronodules",
                    "pneumoconiosis with small nodular opacities on chest X-ray"],
    },
    "silicosis_pmf": {
        "en": "Complicated silicosis (PMF) pattern", "hi": "गंभीर सिलिकोसिस (PMF)",
        "prompts": ["chest X-ray showing progressive massive fibrosis in silicosis with large upper lobe conglomerate masses",
                    "complicated silicosis with bilateral upper zone masses on chest radiograph"],
    },
    "tuberculosis": {
        "en": "Tuberculosis pattern", "hi": "टीबी (क्षय रोग) के लक्षण",
        "prompts": ["chest X-ray showing pulmonary tuberculosis with cavity",
                    "tuberculosis chest radiograph with upper lobe consolidation and cavitation"],
    },
    "other": {
        "en": "Other abnormality", "hi": "अन्य असामान्यता",
        "prompts": ["chest X-ray showing pleural effusion", "chest X-ray showing pneumonia consolidation",
                    "chest X-ray showing cardiomegaly"],
    },
}
CXR_PROMPTS = ["a chest X-ray radiograph", "a frontal chest radiograph of the lungs"]
NON_CXR_PROMPTS = ["a photograph of a person", "a photograph of a landscape or building",
                   "a CT scan slice", "a photo of a document or text", "a photograph of a plant leaf",
                   "an X-ray of a hand or a limb"]

# torchxrayvision findings that matter for silicosis, shown as supporting evidence.
FINDINGS = [
    ("Nodule", "Nodules"), ("Mass", "Large opacity / mass"), ("Fibrosis", "Fibrosis"),
    ("Lung Opacity", "Lung opacity"), ("Pleural_Thickening", "Pleural thickening"),
    ("Emphysema", "Emphysema"), ("Infiltration", "Infiltration"), ("Consolidation", "Consolidation"),
    ("Effusion", "Pleural effusion"), ("Enlarged Cardiomediastinum", "Hilar / mediastinal enlargement"),
]
CAM_TARGETS = ["Nodule", "Mass", "Fibrosis", "Lung Opacity"]

OCCUPATIONS = {
    "sandstone_mining": {"en": "Sandstone / stone mining", "hi": "पत्थर खदान", "f": 1.0},
    "stone_cutting": {"en": "Stone cutting & carving", "hi": "पत्थर कटाई / नक्काशी", "f": 1.0},
    "crusher": {"en": "Stone crusher / grinding", "hi": "क्रेशर / पिसाई", "f": 0.9},
    "foundry_glass": {"en": "Foundry, glass, ceramics", "hi": "फाउंड्री / कांच / सिरेमिक", "f": 0.7},
    "construction": {"en": "Construction drilling / sandblasting", "hi": "निर्माण ड्रिलिंग", "f": 0.6},
    "other": {"en": "Other / no silica work", "hi": "अन्य", "f": 0.1},
}
MASK = {"never": 1.0, "sometimes": 0.75, "always": 0.5}
SYMPTOMS = {
    "cough": "Cough > 2 weeks", "breathless": "Breathlessness on exertion", "chest_pain": "Chest pain",
    "weight_loss": "Weight loss", "fever_sweats": "Fever / night sweats", "hemoptysis": "Blood in sputum",
}
TB_RED_FLAGS = {"weight_loss", "fever_sweats", "hemoptysis"}

METHODS = [
    {"id": "history", "icon": "📝", "name": "Occupational exposure history",
     "what": "Years in silica work, job type (mining, carving, crusher), wet vs dry methods, respirator use.",
     "role": "First and cheapest filter — silicosis needs silica exposure; usually 10+ years (earlier with heavy dust).",
     "lovaic": "Digital intake at the screening camp; converted into an exposure score.", "status": "In this demo"},
    {"id": "symptoms", "icon": "🗣️", "name": "Symptom screening",
     "what": "Chronic cough, breathlessness, chest pain; TB red flags (fever, weight loss, blood in sputum).",
     "role": "Non-specific, but prioritises who gets imaging first and flags possible TB.",
     "lovaic": "Checklist in Hindi/English feeding the risk score and TB rule.", "status": "In this demo"},
    {"id": "cxr", "icon": "🩻", "name": "Chest X-ray (PA) + ILO classification",
     "what": "Small rounded opacities in upper zones, eggshell calcification of hilar nodes, large opacities (PMF).",
     "role": "Standard tool for screening and Pneumoconiosis Board certification (ILO reading).",
     "lovaic": "AI pre-read in seconds: pattern class, findings, heatmap & zone map — prioritises films for the radiologist.",
     "status": "AI live"},
    {"id": "hrct", "icon": "🧊", "name": "HRCT chest",
     "what": "Detects nodules earlier than X-ray; shows PMF, emphysema and lymph-node calcification clearly.",
     "role": "Used when X-ray is equivocal or for complications — costlier, more radiation, district-hospital level.",
     "lovaic": "Auto-referral when X-ray AI is equivocal; CT AI is on the roadmap.", "status": "Referral"},
    {"id": "spiro", "icon": "🌬️", "name": "Spirometry / lung function (PFT)",
     "what": "FEV1, FVC, FEV1/FVC — restrictive, obstructive or mixed pattern.",
     "role": "Measures disability and progression; supports compensation grading. Not diagnostic alone.",
     "lovaic": "Values captured into the risk score; portable spirometers at camps.", "status": "In this demo"},
    {"id": "tb", "icon": "🧫", "name": "TB co-screening (CBNAAT / TrueNat)",
     "what": "Sputum molecular test for tuberculosis.",
     "role": "Silicosis sharply raises TB risk (silico-tuberculosis) — every suspected case should be tested.",
     "lovaic": "Auto-flag from X-ray pattern + red-flag symptoms → NTEP referral.", "status": "Auto-flag"},
    {"id": "worksite", "icon": "⛏️", "name": "Worksite dust & PPE surveillance",
     "what": "Respirable silica sampling, dust-plume monitoring, respirator & wet-cutting compliance.",
     "role": "Prevention — the only real cure. Catches exposure before disease.",
     "lovaic": "Camera AI on existing CCTV/phones: dust-plume detection + respirator check per worker.",
     "status": "AI live"},
    {"id": "biopsy", "icon": "🔬", "name": "Lung biopsy / histopathology",
     "what": "Silicotic nodules under the microscope.",
     "role": "Rarely needed — only when imaging and history don't agree.", "lovaic": "Clinical pathway only.",
     "status": "Clinical only"},
    {"id": "research", "icon": "🧪", "name": "Emerging methods",
     "what": "Serum biomarkers (e.g. CC16, KL-6), cough-sound AI, mobile X-ray vans with AI.",
     "role": "Research stage — promising for cheap mass screening, not yet standard.",
     "lovaic": "Platform can plug these in as they mature.", "status": "Research"},
]

# Rajasthan stone-mining districts (lat, lon, relative burden for simulation).
DISTRICTS = {
    "Jodhpur": ("जोधपुर", 26.24, 73.02, 1.0), "Karauli": ("करौली", 26.50, 77.02, 0.85),
    "Dholpur": ("धौलपुर", 26.70, 77.89, 0.7), "Bharatpur": ("भरतपुर", 26.90, 77.29, 0.6),
    "Bhilwara": ("भीलवाड़ा", 25.35, 74.63, 0.75), "Sirohi": ("सिरोही", 24.89, 72.86, 0.65),
    "Nagaur": ("नागौर", 27.04, 74.72, 0.6), "Rajsamand": ("राजसमंद", 25.07, 73.88, 0.45),
    "Udaipur": ("उदयपुर", 24.58, 73.71, 0.4), "Jaisalmer": ("जैसलमेर", 26.92, 70.91, 0.35),
    "Bundi": ("बूंदी", 25.44, 75.64, 0.45), "Kota": ("कोटा", 25.18, 75.83, 0.4),
    "Barmer": ("बाड़मेर", 25.75, 71.39, 0.3), "Jhunjhunu": ("झुंझुनू", 28.13, 75.40, 0.3),
    "Alwar": ("अलवर", 27.55, 76.60, 0.35), "Dausa": ("दौसा", 26.89, 76.34, 0.4),
    "Ajmer": ("अजमेर", 26.45, 74.64, 0.35), "Bikaner": ("बीकानेर", 28.02, 73.31, 0.25),
}
SITE_NAMES = ["Sandstone quarry", "Stone crusher unit", "Carving workshop", "Granite cutting unit", "Mine cluster"]

# Sample images shipped in the frontend (/public/silicosis). Wikimedia Commons.
SAMPLES = [
    {"id": "silicosis-simple", "file": "silicosis-simple.jpg", "kind": "xray", "title": "Simple silicosis",
     "note": "Small nodules, both lungs", "credit": "Gumersindorego, Wikimedia Commons, CC BY-SA 3.0"},
    {"id": "silicosis-nodular", "file": "silicosis-nodular.jpg", "kind": "xray", "title": "Nodular silicosis",
     "note": "Diffuse small opacities", "credit": "Hellerhoff, Wikimedia Commons, CC BY-SA 3.0"},
    {"id": "silicosis-complicated", "file": "silicosis-complicated.jpg", "kind": "xray",
     "title": "Complicated silicosis (PMF)", "note": "Upper-zone conglomerate masses",
     "credit": "Gumersindorego, Wikimedia Commons, CC BY-SA 3.0"},
    {"id": "silicosis-fibrothorax", "file": "silicosis-fibrothorax.png", "kind": "xray",
     "title": "Silicosis with fibrothorax", "note": "Fibrothorax + pleural effusion",
     "credit": "Salih M et al., Wikimedia Commons, CC BY 3.0"},
    {"id": "tb-cavity", "file": "tb-cavity.jpg", "kind": "xray", "title": "Tuberculosis (cavity)",
     "note": "Silico-TB check", "credit": "CDC / Public domain, via Wikimedia Commons"},
    {"id": "normal-1", "file": "normal-1.png", "kind": "xray", "title": "Normal chest X-ray",
     "note": "Control", "credit": "Stillwaterising, Wikimedia Commons, CC0"},
    {"id": "normal-2", "file": "normal-2.jpg", "kind": "xray", "title": "Normal chest X-ray",
     "note": "Control", "credit": "Mikael Häggström, Wikimedia Commons, CC0"},
    {"id": "site-quarry-dust", "file": "site-quarry-dust.jpg", "kind": "site", "title": "Dry stone cutting",
     "note": "Dust plume, no respirator", "credit": "Wikimedia Commons, CC BY-SA 4.0 ('Dust in lime stone quarry')"},
    {"id": "site-crusher", "file": "site-crusher.jpg", "kind": "site", "title": "Crusher site",
     "note": "Haul road dust", "credit": "Wikimedia Commons, CC BY 4.0 ('Pakur stone crushing plant')"},
]

# --------------------------------------------------------------------------- #
# Models (lazy, thread-safe)
# --------------------------------------------------------------------------- #
_M: dict[str, Any] = {}
_LOCK = threading.Lock()


def _load() -> dict[str, Any]:
    if "clip" not in _M:
        with _LOCK:
            if "clip" not in _M:
                import open_clip
                import torch
                import torchvision
                import torchxrayvision as xrv

                clip, pre = open_clip.create_model_from_pretrained(BIOMEDCLIP_ID)
                tok = open_clip.get_tokenizer(BIOMEDCLIP_ID)
                clip.eval()

                def embed(texts: list[str]):
                    with torch.no_grad():
                        e = clip.encode_text(tok(texts, context_length=256))
                    e = e / e.norm(dim=-1, keepdim=True)
                    m = e.mean(0)
                    return m / m.norm()

                cls_keys = list(CLASSES)
                cls_emb = torch.stack([embed(CLASSES[k]["prompts"]) for k in cls_keys])
                gate_emb = torch.stack([embed(CXR_PROMPTS)] + [embed([p]) for p in NON_CXR_PROMPTS])

                dn = xrv.models.DenseNet(weights=XRV_WEIGHTS).eval()
                tf = torchvision.transforms.Compose(
                    [xrv.datasets.XRayCenterCrop(), xrv.datasets.XRayResizer(224)])
                _M.update(clip=clip, pre=pre, cls_keys=cls_keys, cls_emb=cls_emb, gate_emb=gate_emb,
                          scale=float(clip.logit_scale.exp()), dn=dn, tf=tf, xrv=xrv)
    return _M


def warmup() -> None:
    def _w():
        try:
            _load()
            print("[silicosis] X-ray models ready", flush=True)
        except Exception as e:  # noqa: BLE001
            print(f"[silicosis] warmup failed: {e}", flush=True)
    threading.Thread(target=_w, daemon=True).start()


# --------------------------------------------------------------------------- #
# Storage
# --------------------------------------------------------------------------- #
_DB_LOCK = threading.Lock()


def _db_path() -> str:
    os.makedirs(STORE, exist_ok=True)
    return os.path.join(STORE, "screenings.json")


def _read_db() -> list[dict[str, Any]]:
    try:
        with open(_db_path()) as f:
            return json.load(f)
    except Exception:  # noqa: BLE001
        return []


def _write_db(rows: list[dict[str, Any]]) -> None:
    with open(_db_path(), "w") as f:
        json.dump(rows[-500:], f)


def image_path(rid: str) -> str | None:
    if not rid.isalnum():
        return None
    p = os.path.join(STORE, f"{rid}.jpg")
    return p if os.path.exists(p) else None


def _b64(img: Image.Image, q: int = 85) -> str:
    buf = io.BytesIO()
    img.convert("RGB").save(buf, "JPEG", quality=q)
    return "data:image/jpeg;base64," + base64.b64encode(buf.getvalue()).decode()


# --------------------------------------------------------------------------- #
# X-ray analysis
# --------------------------------------------------------------------------- #
def _gradcam(M: dict[str, Any], x) -> tuple[np.ndarray, dict[str, float]]:
    """Grad-CAM on the DenseNet's last feature map for silicosis-relevant findings."""
    import torch
    import torch.nn.functional as F

    dn = M["dn"]
    feats: dict[str, Any] = {}

    def hook(_m, _i, o):
        feats["a"] = o

    h = dn.features.register_forward_hook(hook)
    try:
        out = dn(x)[0]
        probs = {p: float(v) for p, v in zip(dn.pathologies, out.detach().numpy())}
        a = feats["a"]
        cams = []
        # one CAM per finding, each normalised, weighted by how present it is
        for t in CAM_TARGETS:
            if t not in dn.pathologies:
                continue
            i = dn.pathologies.index(t)
            g = torch.autograd.grad(out[i], a, retain_graph=True)[0]
            c = F.relu((g.mean(dim=(2, 3), keepdim=True) * a).sum(1))[0].detach().numpy()
            if c.max() > 0:
                cams.append((c / c.max()) * max(0.15, probs[t]))
        cam = np.mean(cams, 0) if cams else np.zeros(a.shape[2:], np.float32)
    finally:
        h.remove()
    cam = cam - cam.min()
    cam = cam / (cam.max() + 1e-6)
    return cam, probs


def _lung_mask(size: int) -> np.ndarray:
    """Soft two-ellipse mask over the lung fields of a centre-cropped PA film."""
    import cv2
    m = np.zeros((224, 224), np.float32)
    cv2.ellipse(m, (72, 108), (46, 82), 0, 0, 360, 1.0, -1)
    cv2.ellipse(m, (152, 108), (46, 82), 0, 0, 360, 1.0, -1)
    m = cv2.GaussianBlur(m, (0, 0), 6)
    return cv2.resize(m, (size, size))


def _lung_cam(cam: np.ndarray, size: int = 224) -> np.ndarray:
    import cv2
    up = cv2.GaussianBlur(cv2.resize(cam, (size, size), interpolation=cv2.INTER_CUBIC), (0, 0), size / 40)
    up = np.clip(up, 0, None) * _lung_mask(size)
    return up / (up.max() + 1e-6)


def _zones(cam: np.ndarray) -> list[dict[str, Any]]:
    """Upper/middle/lower × right/left lung share of the heatmap.

    Radiological convention: patient's right is on the viewer's left.
    """
    c = _lung_cam(cam)[26:190, 26:198]
    h, w = c.shape
    total = float(c.sum()) + 1e-6
    out = []
    for zi, zn in enumerate(["Upper", "Middle", "Lower"]):
        for si, sn in enumerate(["Right", "Left"]):
            part = c[zi * h // 3:(zi + 1) * h // 3, si * w // 2:(si + 1) * w // 2]
            out.append({"zone": zn, "side": sn, "share": round(float(part.sum()) / total, 3)})
    return out


def _overlay(gray224: np.ndarray, cam: np.ndarray, strength: float, size: int = 512) -> Image.Image:
    """Heatmap over the film; `strength` (0–1) fades it out on normal-looking films."""
    import cv2
    base = cv2.cvtColor(cv2.resize(gray224, (size, size)), cv2.COLOR_GRAY2BGR)
    up = _lung_cam(cam, size)
    heat = cv2.applyColorMap((up * 255).astype(np.uint8), cv2.COLORMAP_JET)
    alpha = 0.6 * max(0.0, min(1.0, strength))
    mask = (np.clip((up - 0.25) / 0.75, 0, 1) * alpha)[..., None]
    mix = (base * (1 - mask) + heat * mask).astype(np.uint8)
    return Image.fromarray(cv2.cvtColor(mix, cv2.COLOR_BGR2RGB))


def _norm_finding(v: float) -> float:
    """torchxrayvision outputs are calibrated so ~0.5 is the decision threshold."""
    return max(0.0, min(1.0, (v - 0.5) / 0.5))


def _to_float(v: Any) -> float | None:
    try:
        if v in (None, ""):
            return None
        return float(v)
    except (TypeError, ValueError):
        return None


def _clinical(c: dict[str, Any]) -> dict[str, Any]:
    occ = OCCUPATIONS.get(c.get("occupation") or "", OCCUPATIONS["other"])
    years = _to_float(c.get("years")) or 0.0
    mask = MASK.get(c.get("mask") or "sometimes", 0.75)
    exposure = occ["f"] * min(years / 10.0, 1.0) * mask
    if years >= 20:
        exposure = min(1.0, exposure * 1.1)
    syms = [s for s in (c.get("symptoms") or []) if s in SYMPTOMS]
    symptom = min(len(syms) / 3.0, 1.0)

    ratio = _to_float(c.get("fev1_fvc"))
    if ratio is not None and ratio > 1.5:  # entered as a percentage
        ratio /= 100.0
    fvc = _to_float(c.get("fvc_pct"))
    spiro: dict[str, Any] | None = None
    if ratio is not None or fvc is not None:
        obstr = ratio is not None and ratio < 0.70
        restr = fvc is not None and fvc < 80
        if obstr and restr:
            pattern, s = "Mixed (restrictive + obstructive)", 1.0
        elif restr:
            pattern, s = "Restrictive", 0.75
        elif obstr:
            pattern, s = "Obstructive", 0.5
        else:
            pattern, s = "Within normal limits", 0.0
        if fvc is not None and fvc < 50:
            s = 1.0
        spiro = {"pattern": pattern, "score": s, "fev1_fvc": ratio, "fvc_pct": fvc}
    return {"occupation": occ["en"], "occupation_hi": occ["hi"], "years": years,
            "mask": c.get("mask") or "sometimes", "exposure": round(exposure, 3),
            "symptoms": [SYMPTOMS[s] for s in syms], "symptom_keys": syms,
            "symptom": round(symptom, 3), "spirometry": spiro}


def analyze_xray(raw: bytes, clinical: dict[str, Any], district: str = "Jodhpur",
                 sample: str | None = None) -> dict[str, Any]:
    import torch

    t0 = time.time()
    M = _load()
    img = Image.open(io.BytesIO(raw))
    img.load()
    rgb = img.convert("RGB")

    # --- 1. Is this a chest X-ray? -------------------------------------
    with torch.no_grad():
        ie = M["clip"].encode_image(M["pre"](rgb)[None])
        ie = ie / ie.norm(dim=-1, keepdim=True)
        gate = (M["scale"] * ie @ M["gate_emb"].T).softmax(-1)[0]
        is_cxr = float(gate[0])
        cls = (M["scale"] * ie @ M["cls_emb"].T).softmax(-1)[0].tolist()
    if is_cxr < 0.5:
        return {"status": "not_xray", "is_cxr": round(is_cxr, 3),
                "message": "This does not look like a frontal chest X-ray. Please upload a PA chest radiograph.",
                "latency_ms": int((time.time() - t0) * 1000)}

    probs = dict(zip(M["cls_keys"], cls))
    p_sil = probs["silicosis_simple"] + probs["silicosis_pmf"]

    # --- 2. Supporting findings + heatmap ------------------------------
    xrv = M["xrv"]
    g = np.array(img.convert("L")).astype(np.float32)
    a = M["tf"](xrv.datasets.normalize(g, 255)[None])
    x = torch.from_numpy(a)[None]
    cam, fprobs = _gradcam(M, x)
    gray224 = ((a[0] + 1024) / 2048 * 255).clip(0, 255).astype(np.uint8)
    zones = _zones(cam)
    upper = sum(z["share"] for z in zones if z["zone"] == "Upper")
    lower = sum(z["share"] for z in zones if z["zone"] == "Lower")
    findings = [{"key": k, "name": n, "prob": round(fprobs.get(k, 0.0), 3),
                 "flag": fprobs.get(k, 0.0) >= 0.55} for k, n in FINDINGS if k in fprobs]
    findings.sort(key=lambda f: -f["prob"])

    # --- 3. Radiology score & indicative band --------------------------
    support = max(_norm_finding(fprobs.get(k, 0.0)) for k in ("Nodule", "Mass", "Fibrosis"))
    cxr_score = min(1.0, 0.8 * p_sil + 0.2 * support)
    abnormal = 1.0 - probs["normal"]
    heat_img = _overlay(gray224, cam, strength=min(1.0, abnormal * 1.4))
    if probs["silicosis_pmf"] >= 0.45:
        band = {"code": "PMF", "label": "Large opacities suspected (complicated silicosis / PMF)",
                "hi": "बड़े धब्बे — गंभीर सिलिकोसिस की आशंका"}
    elif probs["silicosis_simple"] >= 0.6:
        band = {"code": "1+", "label": "Small rounded opacities suspected (profusion ≥ 1)",
                "hi": "छोटे गोल धब्बे — सिलिकोसिस की आशंका"}
    elif p_sil >= 0.35:
        band = {"code": "0/1–1/0", "label": "Equivocal — needs radiologist / HRCT review",
                "hi": "संदिग्ध — विशेषज्ञ जाँच ज़रूरी"}
    else:
        band = {"code": "0", "label": "No silicotic opacities suspected", "hi": "सिलिकोसिस के धब्बे नहीं दिखे"}

    # --- 4. Fuse with clinical evidence --------------------------------
    cl = _clinical(clinical)
    parts = [("X-ray AI", 0.55, cxr_score), ("Exposure", 0.25, cl["exposure"]), ("Symptoms", 0.10, cl["symptom"])]
    if cl["spirometry"]:
        parts.append(("Spirometry", 0.10, cl["spirometry"]["score"]))
    wsum = sum(w for _, w, _ in parts)
    risk = round(100 * sum(w * s for _, w, s in parts) / wsum)
    if cl["exposure"] < 0.15 and p_sil < 0.5:
        risk = min(risk, 35)  # silicosis needs silica exposure
    if risk >= 75:
        cat = ("very_high", "Very high", "बहुत अधिक", "critical")
    elif risk >= 55:
        cat = ("high", "High", "अधिक", "high")
    elif risk >= 30:
        cat = ("moderate", "Moderate", "मध्यम", "moderate")
    else:
        cat = ("low", "Low", "कम", "low")

    tb_flag = (probs["tuberculosis"] >= 0.25
               or bool(set(cl["symptom_keys"]) & TB_RED_FLAGS)
               or (p_sil >= 0.5 and "cough" in cl["symptom_keys"]))

    actions: list[dict[str, str]] = []
    if cat[0] in ("high", "very_high"):
        actions.append({"icon": "🏥", "t": "Refer to District Pneumoconiosis Board for ILO reading & certification",
                        "hi": "न्यूमोकोनियोसिस बोर्ड को रेफर करें"})
        actions.append({"icon": "📋", "t": "Register on the state silicosis portal — relief under the Rajasthan Pneumoconiosis Policy after certification",
                        "hi": "सिलिकोसिस पोर्टल पर पंजीकरण — प्रमाणन के बाद सहायता"})
        actions.append({"icon": "🚫", "t": "Advise removal from further silica exposure; employer & Mines Dept notified",
                        "hi": "धूल वाले काम से हटने की सलाह"})
    elif cat[0] == "moderate":
        actions.append({"icon": "🧊", "t": "Radiologist over-read; HRCT at district hospital if X-ray equivocal",
                        "hi": "रेडियोलॉजिस्ट जाँच / HRCT"})
        actions.append({"icon": "📅", "t": "Re-screen in 6 months; enforce wet cutting & N95/P2 respirator",
                        "hi": "6 महीने में दोबारा जाँच; मास्क व गीली कटाई"})
    else:
        actions.append({"icon": "📅", "t": "Annual surveillance X-ray while in silica work",
                        "hi": "हर साल जाँच"})
    if tb_flag:
        actions.insert(0, {"icon": "🧫", "t": "TB test now — sputum CBNAAT / TrueNat (NTEP); silicosis raises TB risk",
                           "hi": "तुरंत टीबी जाँच (बलगम CBNAAT)"})
    if not cl["spirometry"] and cat[0] != "low":
        actions.append({"icon": "🌬️", "t": "Spirometry to grade lung-function loss", "hi": "फेफड़ों की क्षमता जाँच"})

    rid = uuid.uuid4().hex[:12]
    os.makedirs(STORE, exist_ok=True)
    thumb = rgb.copy()
    thumb.thumbnail((420, 420))
    thumb.save(os.path.join(STORE, f"{rid}.jpg"), "JPEG", quality=80)
    row = {"id": rid, "ts": datetime.now().isoformat(timespec="seconds"), "district": district,
           "risk": risk, "category": cat[1], "severity": cat[3], "band": band["code"],
           "top": max(probs, key=probs.get), "tb_flag": tb_flag, "occupation": cl["occupation"],
           "years": cl["years"], "sample": sample}
    with _DB_LOCK:
        rows = _read_db()
        rows.append(row)
        _write_db(rows)

    return {
        "status": "ok", "id": rid, "is_cxr": round(is_cxr, 3),
        "classes": [{"id": k, "en": CLASSES[k]["en"], "hi": CLASSES[k]["hi"], "prob": round(v, 3)}
                    for k, v in sorted(probs.items(), key=lambda kv: -kv[1])],
        "silicosis_prob": round(p_sil, 3), "cxr_score": round(cxr_score, 3), "band": band,
        "findings": findings, "zones": zones,
        "upper_zone_predominant": upper > lower * 1.15,
        "heatmap": _b64(heat_img), "input": _b64(Image.fromarray(gray224).resize((512, 512))),
        "clinical": cl,
        "risk": {"score": risk, "key": cat[0], "label": cat[1], "hi": cat[2], "severity": cat[3],
                 "parts": [{"name": n, "weight": round(w / wsum, 2), "score": round(s, 3)} for n, w, s in parts]},
        "tb_flag": tb_flag, "actions": actions,
        "engine": "LOVAIC Pulmo-AI (BiomedCLIP zero-shot + DenseNet-121 CXR findings)",
        "latency_ms": int((time.time() - t0) * 1000),
        "disclaimer": "Screening support only — not a diagnosis. Certification is by the Pneumoconiosis Board.",
    }


# --------------------------------------------------------------------------- #
# Worksite surveillance — dust plume + respirator use (prevention)
# --------------------------------------------------------------------------- #
_SITE: dict[str, Any] = {}
DUST_PROMPTS = ["a cloud of dust in the air at a work site", "thick airborne stone dust", "hazy dusty air with dust plume"]
CLEAR_PROMPTS = ["clear air at an outdoor work site", "a clean site with no dust in the air"]
MASK_ON = ["a worker wearing a dust mask respirator over the face", "a person with a face mask"]
MASK_OFF = ["a worker with uncovered face and no mask", "a person without a face mask"]


def _site_models():
    if "emb" not in _SITE:
        import torch
        from app import agri  # reuse the general CLIP already loaded for Fasal Rakshak
        M = agri._load()
        proc, model = M["proc"], M["model"]

        def emb(texts):
            with torch.no_grad():
                e = model.get_text_features(**proc(text=texts, return_tensors="pt", padding=True))
            e = e / e.norm(dim=-1, keepdim=True)
            m = e.mean(0)
            return m / m.norm()
        _SITE.update(proc=proc, model=model, scale=float(model.logit_scale.exp()),
                     dust=torch.stack([emb(DUST_PROMPTS), emb(CLEAR_PROMPTS)]),
                     mask=torch.stack([emb(MASK_ON), emb(MASK_OFF)]))
    return _SITE


def _clip_pair(S, pil: Image.Image, pair) -> float:
    import torch
    with torch.no_grad():
        f = S["model"].get_image_features(**S["proc"](images=pil, return_tensors="pt"))
    f = f / f.norm(dim=-1, keepdim=True)
    return float((S["scale"] * f @ pair.T).softmax(-1)[0][0])


def _dark_channel_haze(rgb: np.ndarray) -> float:
    """Dark-channel prior: dusty/hazy air lifts the per-patch minimum intensity."""
    import cv2
    small = cv2.resize(rgb, (320, int(320 * rgb.shape[0] / rgb.shape[1])))
    dark = cv2.erode(small.min(axis=2), np.ones((15, 15), np.uint8))
    return float(np.clip((np.median(dark) / 255.0 - 0.15) / 0.5, 0, 1))


def _iou(a: list[float], b: list[float]) -> float:
    ix = max(0.0, min(a[2], b[2]) - max(a[0], b[0]))
    iy = max(0.0, min(a[3], b[3]) - max(a[1], b[1]))
    inter = ix * iy
    union = (a[2] - a[0]) * (a[3] - a[1]) + (b[2] - b[0]) * (b[3] - b[1]) - inter
    return inter / union if union > 0 else 0.0


def analyze_worksite(raw: bytes) -> dict[str, Any]:
    import cv2
    from app import vision

    t0 = time.time()
    rgb = vision._read_image(raw)
    S = _site_models()
    pil = Image.fromarray(rgb)
    dust_clip = _clip_pair(S, pil, S["dust"])
    haze = _dark_channel_haze(rgb)
    dust = round(100 * (0.7 * dust_clip + 0.3 * haze))

    _r, dets, _counts, _ins = vision._run(rgb, "safety", 0.25)
    people: list[dict[str, Any]] = []
    for d in sorted((d for d in dets if "person" in d["label"].lower()), key=lambda d: -d["confidence"]):
        if all(_iou(d["bbox"], k["bbox"]) < 0.4 for k in people):
            people.append(d)
    bgr = cv2.cvtColor(rgb, cv2.COLOR_RGB2BGR)
    workers = []
    h, w = rgb.shape[:2]
    for d in people[:12]:
        x1, y1, x2, y2 = [int(v) for v in d["bbox"]]
        # head-and-shoulders crop for the respirator check
        hh = max(8, int((y2 - y1) * 0.45))
        crop = rgb[max(0, y1):min(h, y1 + hh), max(0, x1):min(w, x2)]
        p_mask = _clip_pair(S, Image.fromarray(crop), S["mask"]) if crop.size else 0.0
        ok = p_mask >= 0.6
        workers.append({"bbox": [x1, y1, x2, y2], "respirator": ok, "p": round(p_mask, 2)})
        col = (80, 200, 120) if ok else (60, 60, 240)
        cv2.rectangle(bgr, (x1, y1), (x2, y2), col, max(2, w // 400))
        tag = "RESPIRATOR" if ok else "NO RESPIRATOR"
        cv2.putText(bgr, tag, (x1, max(18, y1 - 8)), cv2.FONT_HERSHEY_SIMPLEX, max(0.5, w / 1600), col, 2)
    level = "critical" if dust >= 70 else "high" if dust >= 50 else "moderate" if dust >= 30 else "low"
    banner = f"DUST INDEX {dust}/100 ({level.upper()})"
    cv2.rectangle(bgr, (0, 0), (w, max(34, h // 18)), (20, 20, 20), -1)
    cv2.putText(bgr, banner, (12, max(24, h // 26)), cv2.FONT_HERSHEY_SIMPLEX, max(0.6, w / 1400),
                (71, 179, 255) if dust >= 30 else (120, 220, 120), 2)

    no_mask = sum(1 for x in workers if not x["respirator"])
    alerts = []
    if dust >= 50:
        alerts.append("Visible silica dust plume — switch to wet cutting / water spray and dust extraction now.")
    if no_mask:
        alerts.append(f"{no_mask} worker(s) without a respirator in a dusty zone — N95/P2 mandatory.")
    if not alerts:
        alerts.append("No dust or PPE violation detected in this frame.")
    return {
        "dust_index": dust, "dust_level": level, "dust_clip": round(dust_clip, 3), "haze": round(haze, 3),
        "workers": len(workers), "without_respirator": no_mask,
        "compliance": None if not workers else round(100 * (len(workers) - no_mask) / len(workers)),
        "alerts": alerts, "annotated": vision._encode_jpeg(bgr),
        "engine": "LOVAIC Engine (people) + CLIP zero-shot (dust, respirator) + dark-channel haze",
        "latency_ms": int((time.time() - t0) * 1000),
    }


# --------------------------------------------------------------------------- #
# State dashboard (simulated history + real screenings)
# --------------------------------------------------------------------------- #
def dashboard() -> dict[str, Any]:
    today = datetime.now().date()
    rng = random.Random(int(today.strftime("%Y%m%d")))
    days = [today - timedelta(days=i) for i in range(29, -1, -1)]

    districts = []
    tot_screen = tot_susp = tot_tb = tot_board = 0
    for name, (hi, lat, lon, wgt) in DISTRICTS.items():
        screened = int(wgt * rng.uniform(900, 1300))
        susp_rate = 0.08 + 0.14 * wgt + rng.uniform(-0.02, 0.02)
        suspected = int(screened * susp_rate)
        tb = int(suspected * rng.uniform(0.12, 0.22))
        board = int(suspected * rng.uniform(0.55, 0.8))
        compliance = int(max(28, min(92, 85 - 45 * wgt + rng.uniform(-8, 8))))
        dust = int(max(15, min(95, 30 + 55 * wgt + rng.uniform(-10, 10))))
        districts.append({"district": name, "hi": hi, "lat": lat, "lon": lon, "screened": screened,
                          "suspected": suspected, "rate": round(100 * suspected / screened, 1), "tb": tb,
                          "board": board, "mask_compliance": compliance, "dust": dust,
                          "hotspot": susp_rate > 0.19})
        tot_screen += screened
        tot_susp += suspected
        tot_tb += tb
        tot_board += board

    real = _read_db()
    for r in real:
        for d in districts:
            if d["district"] == r.get("district"):
                d["screened"] += 1
                if r.get("risk", 0) >= 55:
                    d["suspected"] += 1
    tot_screen += len(real)

    trend = {"name": "Workers screened per day", "hours": [], "values": []}
    for i, day in enumerate(days):
        base = tot_screen / 30
        v = int(base * (0.7 + 0.5 * i / 29) * rng.uniform(0.85, 1.15))
        trend["hours"].append(day.strftime("%d %b"))
        trend["values"].append(v + sum(1 for r in real if r["ts"][:10] == day.isoformat()))

    sites = []
    for i in range(8):
        dn = rng.choice([d for d in districts if d["dust"] > 50] or districts)
        dust = int(max(20, min(98, dn["dust"] + rng.uniform(-15, 15))))
        comp = int(max(10, min(95, dn["mask_compliance"] + rng.uniform(-20, 15))))
        sites.append({"name": f"{rng.choice(SITE_NAMES)} #{rng.randint(11, 98)}", "district": dn["district"],
                      "dust": dust, "compliance": comp, "workers": rng.randint(12, 80),
                      "alert": dust >= 70 or comp < 50})
    sites.sort(key=lambda s: (-s["alert"], -s["dust"]))

    avg_comp = round(sum(d["mask_compliance"] for d in districts) / len(districts))
    funnel = [
        {"name": "Workers screened", "value": tot_screen},
        {"name": "AI flagged high risk", "value": tot_susp},
        {"name": "Reviewed by Pneumoconiosis Board", "value": tot_board},
        {"name": "Certified silicosis", "value": int(tot_board * 0.62)},
        {"name": "Silico-TB detected", "value": tot_tb},
    ]
    recent = sorted(real, key=lambda r: r["ts"], reverse=True)[:8]
    return {
        "kpis": [
            {"label": "Workers screened (30d)", "value": f"{tot_screen:,}", "delta": 18, "unit": ""},
            {"label": "AI-flagged high risk", "value": f"{tot_susp:,}", "delta": 6, "unit": ""},
            {"label": "Silico-TB co-detected", "value": f"{tot_tb:,}", "delta": -4, "unit": ""},
            {"label": "Respirator compliance", "value": avg_comp, "delta": 9, "unit": "%"},
        ],
        "districts": sorted(districts, key=lambda d: -d["rate"]),
        "trend": trend, "funnel": funnel, "sites": sites, "recent": recent, "real_screenings": len(real),
        "by_rate": [{"name": d["district"], "value": d["rate"]} for d in
                    sorted(districts, key=lambda d: -d["rate"])[:8]],
    }


def meta() -> dict[str, Any]:
    return {"methods": METHODS, "samples": SAMPLES, "districts": list(DISTRICTS),
            "occupations": [{"id": k, "en": v["en"], "hi": v["hi"]} for k, v in OCCUPATIONS.items()],
            "symptoms": [{"id": k, "en": v} for k, v in SYMPTOMS.items()],
            "classes": [{"id": k, "en": v["en"], "hi": v["hi"]} for k, v in CLASSES.items()]}
