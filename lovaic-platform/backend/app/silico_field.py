"""
SilicoScreen — field-camp triage pipeline for silicosis (inside LOVAIC).

The six steps the programme asked for, end to end:
  1. Acoustic triage      — cough recording → acoustic abnormality index (browser DSP;
                            Google HeAR embeddings + classifier when LOVAIC_HEAR_URL is set)
  2. Spirometry           — FEV1/FVC vs predicted (works alone, and with exposure)
  3. Exposure             — questionnaire + LOVAIC CCTV worksite dust / PPE analytics
  4. Registry             — every screening stored, high-risk cases flagged
  5. ASHA worklist        — flagged workers flow to ASHAs to bring them to the Board
  6. Board confirmation   — radiologist ILO reading + LOVAIC X-ray AI (second reader)
                            + the worker's field data → silicosis / TB decision & certainty
  + Wellness programme by risk tier.

The scoring engine is a faithful port of the SilicoScreen offline field app
(same points, thresholds and overrides), so a record scored on a camp tablet
offline and one scored here agree. The offline app can sync into this registry
(POST /api/silicosis/field/sync, same record format).

Everything here is screening support, not diagnosis.
"""
from __future__ import annotations

import json
import math
import os
import threading
from datetime import date, datetime
from typing import Any

STORE = os.path.join(os.path.dirname(__file__), "..", "storage", "silicosis")
DB_PATH = os.path.join(STORE, "field_registry.json")
_LOCK = threading.Lock()

ETH_ADJ = float(os.getenv("LOVAIC_SPIRO_ETH", "0.9"))
HEAR_URL = os.getenv("LOVAIC_HEAR_URL", "").strip()

# --------------------------------------------------------------------------- #
# Reference data
# --------------------------------------------------------------------------- #
SITES = [
    {"id": "S1", "name": "Site A · Sandstone quarry, Jodhpur dist.", "dust": 78, "ppe": 34},
    {"id": "S2", "name": "Site B · Stone carving cluster, Karauli dist.", "dust": 64, "ppe": 48},
    {"id": "S3", "name": "Site C · Stone crusher unit, Bhilwara dist.", "dust": 86, "ppe": 22},
    {"id": "S4", "name": "Site D · Marble polishing unit, Rajsamand dist.", "dust": 41, "ppe": 71},
    {"id": "NA", "name": "Not linked to a camera site", "dust": None, "ppe": None},
]
JOBS = [
    ("quarry", "Sandstone mining / quarrying", 1.0),
    ("cutting", "Stone cutting, carving, dressing", 1.0),
    ("crusher", "Stone crushing unit", 1.1),
    ("blasting", "Sand blasting / construction", 1.0),
    ("polish", "Marble / granite polishing", 0.8),
    ("other", "Other dusty work", 0.5),
]
MMRC = [
    "0 · Breathless only with strenuous exercise",
    "1 · Short of breath hurrying or walking uphill",
    "2 · Walks slower than peers / stops for breath",
    "3 · Stops for breath after ~100 m",
    "4 · Too breathless to leave house",
]
ASHA_STATUS = ["Pending", "Contacted", "Scheduled at Board", "X-ray done"]

# job → occupation key used by the X-ray AI's clinical fusion
_JOB_TO_OCC = {"quarry": "sandstone_mining", "cutting": "stone_cutting", "crusher": "crusher",
               "blasting": "construction", "polish": "foundry_glass", "other": "other"}

WELLNESS = {
    "Low": [
        ["Prevention at work", "Use water spray while drilling; wear an N95 mask, not cloth.",
         "काम पर पानी का छिड़काव और N95 मास्क।"],
        ["Rescreen", "Come to the next annual camp.", "हर साल जाँच कराएँ।"],
        ["Stop smoking / bidi", "Smoking with silica dust multiplies lung damage.", "बीड़ी-सिगरेट छोड़ें।"],
    ],
    "Borderline": [
        ["Breathing practice, 10 min twice a day",
         "Pursed-lip and belly breathing (timer alongside). Anulom-vilom pranayama if comfortable.",
         "रोज़ दो बार 10 मिनट साँस का अभ्यास।"],
        ["Food", "Protein every meal: dal, chana, eggs, milk. Enough food to keep weight steady.",
         "हर भोजन में दाल, चना, अंडा या दूध।"],
        ["Reduce dust now", "Ask for wet cutting and N95 masks; avoid sweeping dry dust at home.",
         "सूखी धूल से बचें।"],
        ["Watch for TB", "Cough over 2 weeks, fever, night sweats, weight loss → tell the ASHA the same day.",
         "दो हफ्ते से ज़्यादा खाँसी हो तो तुरंत आशा को बताएँ।"],
        ["Repeat spirometry in 3 months", "The ASHA will remind you.", "तीन महीने बाद दोबारा जाँच।"],
    ],
    "High": [
        ["Go to the Board facility for X-ray", "The ASHA will arrange the visit. Carry ID and this report.",
         "एक्स-रे के लिए बोर्ड केंद्र जाएँ।"],
        ["Breathing practice daily", "Pursed-lip breathing helps breathlessness (timer alongside).",
         "रोज़ साँस का अभ्यास।"],
        ["Vaccines", "Ask the PHC about flu and pneumococcal vaccines.", "फ्लू और निमोनिया के टीके।"],
        ["Stop smoking / bidi completely", "", "बीड़ी-सिगरेट पूरी तरह बंद करें।"],
        ["Avoid further silica exposure",
         "Talk to the ASHA about entitlements and alternative work if silicosis is confirmed.",
         "आगे धूल वाले काम से बचें।"],
    ],
}


def _num(v: Any) -> float | None:
    try:
        f = float(v)
        return f if math.isfinite(f) else None
    except (TypeError, ValueError):
        return None


# --------------------------------------------------------------------------- #
# Scoring engine (explainable, points-based) — port of the field app
# --------------------------------------------------------------------------- #
def predicted(r: dict) -> dict | None:
    a, h = _num(r.get("age")), _num(r.get("height"))
    if not (a and h and a >= 18 and h >= 120):
        return None
    if r.get("sex") != "F":
        fev1 = 0.5536 - 0.01303 * a - 0.000172 * a * a + 0.00014098 * h * h
        fvc = -0.1933 + 0.00064 * a - 0.000269 * a * a + 0.00018642 * h * h
    else:
        fev1 = 0.4333 - 0.00361 * a - 0.000194 * a * a + 0.00011496 * h * h
        fvc = -0.3560 + 0.01870 * a - 0.000382 * a * a + 0.00014815 * h * h
    return {"fev1": fev1 * ETH_ADJ, "fvc": fvc * ETH_ADJ}


def spiro_eval(r: dict) -> dict | None:
    s = r.get("spiro") or {}
    fev1, fvc = _num(s.get("fev1")), _num(s.get("fvc"))
    if not (fev1 and fvc and fev1 > 0 and fvc > 0):
        return None
    p = predicted(r)
    ratio = fev1 / fvc
    fvc_pct = 100 * fvc / p["fvc"] if p else None
    fev1_pct = 100 * fev1 / p["fev1"] if p else None
    obs, res = ratio < 0.70, fvc_pct is not None and fvc_pct < 80
    pattern = "Mixed" if obs and res else "Obstructive" if obs else "Restrictive pattern" if res else "Within normal limits"
    return {"ratio": ratio, "fvc_pct": fvc_pct, "fev1_pct": fev1_pct, "pred": p, "pattern": pattern}


def score(r: dict) -> dict:
    parts: list[list] = []
    why: list[str] = []
    e = r.get("exposure") or {}
    job = next((j for j in JOBS if j[0] == e.get("job")), JOBS[5])
    y = _num(e.get("years")) or 0
    ex = (0 if y < 2 else 8 if y < 5 else 15 if y < 10 else 22 if y < 20 else 28) * job[2]
    if y >= 2:
        why.append(f"{y:g} yrs silica exposure ({job[1].lower()})")
    if e.get("dry"):
        ex += 4
        why.append("Dry drilling / cutting without water")
    if e.get("mask") == "never":
        ex += 4
        why.append("Never uses a mask")
    elif e.get("mask") == "sometimes":
        ex += 2
    if (_num(e.get("hours")) or 0) > 8:
        ex += 2
    site = next((s for s in SITES if s["id"] == e.get("site")), None)
    cam = e.get("camera") or {}  # a live LOVAIC worksite analysis overrides the sample site
    dust = _num(cam.get("dust")) if cam else None
    ppe = _num(cam.get("ppe")) if cam else None
    if dust is None and site:
        dust, ppe = site["dust"], site["ppe"]
    if dust is not None:
        ex += dust * 0.05
        if dust >= 70:
            why.append(f"Camera dust index {dust:g}/100 at worksite")
        if ppe is not None and ppe < 50:
            ex += 2
            why.append(f"Only {ppe:g}% PPE compliance seen on camera")
    ex = min(35, ex)
    parts.append(["Exposure", ex, 35])

    mmrc = int(_num(r.get("mmrc")) or 0)
    sy = [0, 1, 3, 5, 6][max(0, min(4, mmrc))]
    if mmrc >= 2:
        why.append(f"Breathlessness mMRC grade {mmrc}")
    if r.get("cough2w"):
        sy += 3
        why.append("Cough for 2 weeks or more")
    if r.get("wtloss"):
        sy += 2
    if r.get("chest"):
        sy += 2
    if r.get("hemo"):
        sy += 2
    tb = bool(r.get("cough2w") or r.get("fever") or r.get("sweats") or r.get("wtloss") or r.get("hemo"))
    sy = min(15, sy)
    parts.append(["Symptoms", sy, 15])

    sp = spiro_eval(r)
    if sp:
        sp_pts = 0
        if sp["fvc_pct"] is not None:
            f = sp["fvc_pct"]
            sp_pts = 0 if f >= 80 else 10 if f >= 70 else 18 if f >= 60 else 25
            if f < 80:
                why.append(f"FVC {round(f)}% of predicted ({sp['pattern'].lower()})")
        if sp["ratio"] < 0.70:
            sp_pts += 5
            why.append(f"FEV1/FVC {sp['ratio']:.2f} (airflow obstruction)")
        parts.append(["Spirometry", min(30, sp_pts), 30])
    else:
        parts.append(["Spirometry", None, 30])

    ac = r.get("acoustic") or {}
    idx = _num(ac.get("index")) if ac else None
    if idx is not None:
        if idx >= 0.5:
            why.append(f"Abnormal cough acoustics (index {idx:.2f})")
        parts.append(["Cough audio", idx * 20, 20])
    else:
        parts.append(["Cough audio", None, 20])

    got = sum(p[1] for p in parts if p[1] is not None)
    mx = sum(p[2] for p in parts if p[1] is not None)
    s = round(100 * got / mx) if mx else 0
    if sp and sp["fvc_pct"] is not None and sp["fvc_pct"] < 60 and y >= 3:
        s = max(s, 60)
        why.append("Override: severe restriction with exposure history")
    if r.get("smoker") and s >= 20:
        why.append("Smoker / bidi user (adds TB & COPD risk)")
    tier = "High" if s >= 60 else "Borderline" if s >= 35 else "Low"
    refer = tier == "High" or tb or (tier == "Borderline" and y >= 10)
    done = sum(1 for p in parts if p[1] is not None)
    return {"score": s, "tier": tier, "tb": tb, "refer": refer,
            "parts": [[n, (round(v, 1) if v is not None else None), m] for n, v, m in parts],
            "why": why, "confidence": "All 4 data points" if done == 4 else f"{done} of 4 data points",
            "next_action": next_action(tier, tb, refer)}


def next_action(tier: str, tb: bool, refer: bool) -> str:
    a = []
    if tb:
        a.append("Collect sputum for NAAT (TrueNat/CBNAAT) today")
    if refer:
        a.append("Refer to Pneumoconiosis Board facility for chest X-ray — ASHA to arrange visit")
    if tier == "Borderline":
        a.append("Enrol in wellness programme, repeat spirometry in 3 months")
    if tier == "Low" and not tb:
        a.append("Prevention advice, rescreen at next annual camp")
    return ". ".join(a) + "."


# --------------------------------------------------------------------------- #
# Registry (server-side, survives across camp tablet → ASHA → Board)
# --------------------------------------------------------------------------- #
def _today() -> str:
    return date.today().isoformat()


def _seed() -> list[dict]:
    T = [["Ramesh Meghwal", 46, "M", 164, "S1", "quarry", 18, True, "never", 3, 1, 1, 0, 2.31, 3.02, .72],
         ["Sita Devi", 38, "F", 152, "S2", "cutting", 9, False, "sometimes", 1, 0, 0, 0, 2.21, 2.62, .31],
         ["Mohan Lal", 52, "M", 160, "S3", "crusher", 24, True, "never", 3, 1, 1, 1, 1.62, 2.18, .81],
         ["Bhanwar Singh", 29, "M", 170, "S1", "quarry", 4, True, "sometimes", 0, 0, 0, 0, 3.61, 4.30, .22],
         ["Kailash Bhil", 41, "M", 166, "S3", "crusher", 12, True, "never", 2, 0, 0, 1, 2.52, 3.05, .58],
         ["Geeta Bai", 35, "F", 150, "S2", "cutting", 7, False, "sometimes", 1, 0, 0, 0, 2.38, 2.80, .28],
         ["Suresh Kumar", 33, "M", 168, "S4", "polish", 6, False, "always", 0, 0, 0, 0, 3.52, 4.15, .18],
         ["Hari Ram", 57, "M", 158, "S1", "quarry", 30, True, "never", 4, 1, 1, 1, 1.31, 1.95, .88],
         ["Pappu Gurjar", 26, "M", 172, "S4", "polish", 3, False, "always", 0, 0, 0, 0, 3.95, 4.60, .15],
         ["Laxmi Devi", 44, "F", 149, "S2", "cutting", 15, True, "sometimes", 2, 1, 0, 0, 1.82, 2.21, .55],
         ["Dinesh Saini", 39, "M", 165, "S3", "crusher", 11, True, "sometimes", 1, 0, 0, 0, 2.95, 3.48, .42],
         ["Bheru Lal", 48, "M", 162, "S1", "quarry", 20, True, "never", 2, 0, 1, 0, 2.10, 2.55, .63],
         ["Kamla Devi", 31, "F", 154, "S4", "polish", 5, False, "always", 0, 0, 0, 0, 2.70, 3.15, .20],
         ["Shankar Bairwa", 50, "M", 163, "S3", "crusher", 22, True, "never", 3, 1, 1, 1, 1.75, 2.30, .74]]
    villages = ["Kaliberi", "Masuria", "Sursagar", "Hindaun", "Karauli"]
    out = []
    for i, t in enumerate(T):
        r = {"id": f"D{i + 1}", "wid": f"RJ-{31040 + i * 7}", "demo": True, "date": _today(), "name": t[0],
             "age": t[1], "sex": t[2], "height": t[3], "weight": 55,
             "phone": ("98" + str(28000000 + i * 3511))[:10], "village": villages[i % 5], "smoker": i % 3 == 0,
             "exposure": {"site": t[4], "job": t[5], "years": t[6], "dry": t[7], "mask": t[8], "hours": 9},
             "mmrc": t[9], "cough2w": bool(t[10]), "wtloss": bool(t[11]), "sweats": bool(t[12]), "fever": False,
             "hemo": False, "chest": t[9] >= 2, "spiro": {"fev1": t[13], "fvc": t[14], "blows": 3},
             "acoustic": {"index": t[15], "source": "demo", "events": 3}}
        r["result"] = score(r)
        r["synced"] = True
        r["asha"] = {"status": ASHA_STATUS[i % 4] if r["result"]["refer"] else "—"}
        if i == 2:
            r["board"] = {"ilo": "2/2", "lo": "None", "naat": "neg", "tbx": False, "date": _today(),
                          "dx": "Silicosis consistent (ILO 2/2) — recommend certification"}
        if i == 7:
            r["board"] = {"ilo": "3/3", "lo": "B", "naat": "pos", "tbx": True, "date": _today(),
                          "dx": "Silico-tuberculosis — start TB treatment now (NTEP); certify silicosis (ILO 3/3, large opacity B)"}
        out.append(r)
    return out


def _read() -> list[dict]:
    if not os.path.exists(DB_PATH):
        rows = _seed()
        _write(rows)
        return rows
    try:
        with open(DB_PATH) as f:
            return json.load(f)
    except Exception:  # noqa: BLE001
        return _seed()


def _write(rows: list[dict]) -> None:
    os.makedirs(STORE, exist_ok=True)
    tmp = DB_PATH + ".tmp"
    with open(tmp, "w") as f:
        json.dump(rows, f)
    os.replace(tmp, DB_PATH)


def _clean(r: dict) -> dict:
    """Keep only known fields from client / offline-app input."""
    keys = ["id", "wid", "name", "age", "sex", "height", "weight", "phone", "village", "smoker", "mmrc",
            "cough2w", "fever", "sweats", "wtloss", "hemo", "chest", "exposure", "spiro", "acoustic", "date",
            "asha", "board", "demo"]
    out = {k: r.get(k) for k in keys if k in r}
    out["name"] = str(out.get("name") or "")[:80]
    out["id"] = str(out.get("id") or f"R{int(datetime.now().timestamp() * 1000)}")[:40]
    if not out.get("date"):
        out["date"] = _today()
    return out


def records() -> list[dict]:
    with _LOCK:
        rows = _read()
    return sorted(rows, key=lambda r: -r["result"]["score"])


def upsert(rec: dict, source: str = "LOVAIC") -> dict:
    r = _clean(rec)
    r["result"] = score(r)
    r["synced"] = True
    r["source"] = source
    with _LOCK:
        rows = _read()
        old = next((x for x in rows if x["id"] == r["id"]), None)
        if old:
            r.setdefault("asha", old.get("asha"))
            r.setdefault("board", old.get("board"))
            rows = [r if x["id"] == r["id"] else x for x in rows]
        else:
            rows.append(r)
        if not r.get("asha"):
            r["asha"] = {"status": "Pending" if r["result"]["refer"] else "—"}
        _write(rows)
    return r


def sync(items: list[dict]) -> dict:
    """Accept a batch from the SilicoScreen offline field app."""
    saved = [upsert(x, source="field app") for x in items[:500] if isinstance(x, dict)]
    return {"ok": True, "synced": len(saved), "ids": [s["id"] for s in saved]}


def set_asha(rid: str, status: str) -> dict | None:
    if status not in ASHA_STATUS:
        return None
    with _LOCK:
        rows = _read()
        for r in rows:
            if r["id"] == rid:
                r["asha"] = {"status": status, "updated": datetime.now().isoformat(timespec="seconds")}
                _write(rows)
                return r
    return None


def history(r: dict, rows: list[dict]) -> list[dict]:
    w, p = str(r.get("wid") or "").strip().lower(), str(r.get("phone") or "").strip()
    return [x for x in rows if x["id"] != r["id"] and (
        (w and str(x.get("wid", "")).lower() == w) or (len(p) >= 10 and x.get("phone") == p))]


def clear_demo() -> int:
    with _LOCK:
        rows = _read()
        keep = [r for r in rows if not r.get("demo")]
        _write(keep)
    return len(rows) - len(keep)


def reseed() -> int:
    with _LOCK:
        rows = [r for r in _read() if not r.get("demo")] + _seed()
        _write(rows)
    return len(rows)


# --------------------------------------------------------------------------- #
# Step 6 — Board confirmation: radiologist + LOVAIC X-ray AI + field data
# --------------------------------------------------------------------------- #
def _logit(p: float) -> float:
    p = min(0.999, max(0.001, p))
    return math.log(p / (1 - p))


def _sig(x: float) -> float:
    return 1 / (1 + math.exp(-x))


def xray_clinical(r: dict) -> dict:
    """The record's field data in the X-ray AI's clinical-input format."""
    e = r.get("exposure") or {}
    sp = spiro_eval(r) or {}
    sym = []
    if r.get("cough2w"):
        sym.append("cough")
    if (_num(r.get("mmrc")) or 0) >= 2:
        sym.append("breathless")
    if r.get("chest"):
        sym.append("chest_pain")
    if r.get("wtloss"):
        sym.append("weight_loss")
    if r.get("fever") or r.get("sweats"):
        sym.append("fever_sweats")
    if r.get("hemo"):
        sym.append("hemoptysis")
    return {"occupation": _JOB_TO_OCC.get(e.get("job"), "other"), "years": e.get("years"),
            "mask": e.get("mask") or "sometimes", "symptoms": sym,
            "fev1_fvc": f"{sp['ratio']:.2f}" if sp else "",
            "fvc_pct": f"{sp['fvc_pct']:.0f}" if sp and sp.get("fvc_pct") else ""}


def fuse_certainty(field_score: float, ai: dict | None) -> dict:
    """Combine the camp risk score (prior) with the X-ray AI (evidence).

    prior   = 5% + 60% × field score — a high-risk camp result already raises
              the odds; a low one keeps them low.
    evidence = logit of the X-ray AI's silicosis probability (scaled 1.4).
    Demo calibration: to be fitted on Board-certified cases before use.
    """
    prior = 0.05 + 0.60 * field_score / 100
    if not ai:
        return {"silicosis": round(prior, 3), "tb": None, "basis": "field data only (no X-ray AI)"}
    # A zero-shot reader is never certain: keep its evidence within 3–95% and the
    # fused answer at most 97%, so the screen never claims a 100% diagnosis.
    p_sil = min(0.95, max(0.03, float(ai.get("silicosis_prob") or 0)))
    p_tb = next((c["prob"] for c in ai.get("classes", []) if c["id"] == "tuberculosis"), 0.0)
    post = min(0.97, max(0.02, _sig(_logit(prior) + 1.4 * _logit(p_sil))))
    return {"silicosis": round(post, 3), "tb": round(float(p_tb), 3), "prior": round(prior, 3),
            "xray_ai": round(p_sil, 3), "basis": "camp risk score (prior) × X-ray AI (evidence)"}


def board_decision(rid: str, ilo: str, lo: str, naat: str, tbx: bool, ai: dict | None) -> dict | None:
    with _LOCK:
        rows = _read()
        r = next((x for x in rows if x["id"] == rid), None)
        if not r:
            return None
        sil = (ilo[:1].isdigit() and int(ilo[:1]) >= 1) or lo != "None"
        tb_ai = bool(ai and ai.get("tb_flag"))
        lo_txt = f", large opacity {lo}" if lo != "None" else ""
        if sil and naat == "pos":
            dx = f"Silico-tuberculosis — start TB treatment now (NTEP); certify silicosis (ILO {ilo}{lo_txt})"
        elif sil:
            dx = f"Silicosis consistent (ILO {ilo}{lo_txt}) — recommend certification"
            if (tbx or tb_ai) and naat == "nd":
                dx += "; send sputum NAAT to rule out TB"
        elif naat == "pos":
            dx = "Pulmonary TB without radiological silicosis — start TB treatment; rescreen for silicosis in 1 year"
        elif (tbx or tb_ai) and naat == "nd":
            dx = "TB features on X-ray — sputum NAAT required before final decision"
        else:
            dx = f"No radiological silicosis (ILO {ilo}) — continue wellness programme and annual surveillance"
        cert = fuse_certainty(r["result"]["score"], ai)
        agree = None
        if ai:
            ai_sil = (ai.get("silicosis_prob") or 0) >= 0.5
            agree = "AI agrees with the radiologist" if ai_sil == sil else \
                "AI disagrees with the radiologist — second radiologist review advised"
        r["board"] = {"ilo": ilo, "lo": lo, "naat": naat, "tbx": tbx, "dx": dx, "date": _today(),
                      "certainty": cert, "ai_agreement": agree,
                      "ai": None if not ai else {k: ai.get(k) for k in ("id", "silicosis_prob", "band", "tb_flag")}}
        r["asha"] = {"status": "X-ray done"}
        _write(rows)
        return r


# --------------------------------------------------------------------------- #
# Dashboard / payload / meta
# --------------------------------------------------------------------------- #
def dashboard() -> dict:
    rows = records()
    n = len(rows)
    tier = {t: sum(1 for r in rows if r["result"]["tier"] == t) for t in ("High", "Borderline", "Low")}
    ref = sum(1 for r in rows if r["result"]["refer"])
    tb = sum(1 for r in rows if r["result"]["tb"])
    conf = sum(1 for r in rows if r.get("board") and "Silic" in r["board"]["dx"] and "No radiological" not in r["board"]["dx"])
    by_site = []
    for s in SITES:
        if s["dust"] is None:
            continue
        rs = [r for r in rows if (r.get("exposure") or {}).get("site") == s["id"]]
        by_site.append({"site": s["name"], "screened": len(rs), "dust": s["dust"], "ppe": s["ppe"],
                        "mean_score": round(sum(r["result"]["score"] for r in rs) / len(rs)) if rs else None})
    asha = {st: sum(1 for r in rows if (r.get("asha") or {}).get("status") == st) for st in ASHA_STATUS}
    return {"screened": n, "tiers": tier, "referred": ref, "tb": tb, "confirmed": conf,
            "xray_saved_pct": round(100 * (n - ref) / n) if n else 0, "by_site": by_site, "asha": asha,
            "demo_records": sum(1 for r in rows if r.get("demo"))}


def asha_payload() -> list[dict]:
    return [{"worker_id": r.get("wid"), "name": r.get("name"), "phone": r.get("phone"), "village": r.get("village"),
             "risk_score": r["result"]["score"], "tier": r["result"]["tier"], "presumptive_tb": r["result"]["tb"],
             "action": r["result"]["next_action"], "status": (r.get("asha") or {}).get("status"),
             "screened_on": r.get("date")} for r in records() if r["result"]["refer"]]


def meta() -> dict:
    return {"sites": SITES, "jobs": [{"id": j[0], "name": j[1]} for j in JOBS], "mmrc": MMRC,
            "asha_status": ASHA_STATUS, "wellness": WELLNESS, "eth_adj": ETH_ADJ, "hear": bool(HEAR_URL)}


def hear_predict(clips: list[list[float]]) -> dict:
    """Proxy cough clips to the HeAR service (hear_service.py) when configured."""
    if not HEAR_URL:
        return {"error": "HeAR service not configured (set LOVAIC_HEAR_URL)"}
    import urllib.request

    body = json.dumps({"sample_rate": 16000, "clips": clips[:10]}).encode()
    req = urllib.request.Request(HEAR_URL.rstrip("/") + "/predict", data=body,
                                 headers={"Content-Type": "application/json"})
    try:
        with urllib.request.urlopen(req, timeout=30) as resp:
            return json.loads(resp.read())
    except Exception as e:  # noqa: BLE001
        return {"error": f"HeAR service unreachable: {e}"}
