"""
Image embeddings for the Lost & Found visual search ("LOVAIC Match").

DINOv2-small (Meta, Apache-2.0, ~85 MB) — a self-supervised backbone whose
features capture the *specific* object (texture, stitching, logo, wear), not
just its category. On our sample pairs it ranks the same backpack / wallet
photographed from another side above look-alike bags and wallets, where an
ImageNet ResNet or CLIP could not tell them apart.
"""
from __future__ import annotations

import io
import threading

import numpy as np
from PIL import Image

REPO = "facebook/dinov2-small"
DIM = 384

_M: dict = {}
_LOCK = threading.Lock()


def _load():
    if not _M:
        with _LOCK:
            if not _M:
                from transformers import AutoImageProcessor, AutoModel

                _M["proc"] = AutoImageProcessor.from_pretrained(REPO)
                _M["model"] = AutoModel.from_pretrained(REPO).eval()
    return _M["proc"], _M["model"]


def embed(raw: bytes) -> list[float]:
    import torch

    proc, model = _load()
    img = Image.open(io.BytesIO(raw)).convert("RGB")
    with torch.no_grad():
        feat = model(**proc(images=img, return_tensors="pt")).pooler_output[0].numpy()
    norm = np.linalg.norm(feat) + 1e-8
    return (feat / norm).astype("float32").tolist()


def cosine(a: list[float], b: list[float]) -> float:
    va, vb = np.asarray(a, dtype="float32"), np.asarray(b, dtype="float32")
    if va.shape != vb.shape:
        return 0.0
    return float(np.dot(va, vb))  # already L2-normalized


def match_pct(cos: float) -> float:
    """Cosine → 0-1 'match' for display. DINOv2 cosines for the same object
    seen from another side sit ~0.5-0.8; unrelated objects ~0-0.3."""
    return float(min(1.0, max(0.0, (cos - 0.15) / 0.65)))
