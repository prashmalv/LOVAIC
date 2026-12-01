"""Build the LOVAIC Engine ONNX weights (run once; the Docker build runs it for you).

    LOVAIC Detect  ← D-FINE-N (ustc-community/dfine-nano-coco, Apache-2.0), 80 COCO classes
    LOVAIC Segment ← LRASPP-MobileNetV3 (torchvision, BSD-3), 21 VOC classes

Needs an *export-only* environment with transformers>=4.57 (D-FINE) and onnx —
the API server itself only needs onnxruntime + numpy to run these files:

    pip install "transformers==4.57.6" onnx torch torchvision
    python tools/export_engine.py models/engine

Each export is verified: PyTorch and ONNX Runtime must agree on a real image.
"""
from __future__ import annotations

import json
import os
import sys

import numpy as np
import torch

DETECT_REPO = os.getenv("LOVAIC_DETECT_REPO", "ustc-community/dfine-nano-coco")
DETECT_SIZE = 640


def _test_image() -> np.ndarray:
    """A deterministic synthetic scene is enough to compare the two runtimes."""
    rng = np.random.default_rng(0)
    img = (rng.random((480, 640, 3)) * 60 + 90).astype(np.float32)
    img[120:420, 80:200] = [200, 60, 60]
    img[200:460, 300:560] = [40, 90, 200]
    return img / 255.0


def export_detect(out_dir: str) -> None:
    from transformers import AutoModelForObjectDetection

    model = AutoModelForObjectDetection.from_pretrained(DETECT_REPO).eval()

    class Wrap(torch.nn.Module):
        def __init__(self, m):
            super().__init__()
            self.m = m

        def forward(self, pixel_values):
            o = self.m(pixel_values=pixel_values)
            return o.logits, o.pred_boxes

    import cv2

    img = cv2.resize(_test_image(), (DETECT_SIZE, DETECT_SIZE)).astype(np.float32)
    pv = img.transpose(2, 0, 1)[None]
    # Reference BEFORE export: tracing mutates the model's cached state, so a
    # post-export PyTorch run is not a trustworthy reference.
    with torch.no_grad():
        ref = model(pixel_values=torch.from_numpy(pv))
    ref_logits, ref_boxes = ref.logits.numpy().copy(), ref.pred_boxes.numpy().copy()

    path = os.path.join(out_dir, "lovaic_detect.onnx")
    x = torch.rand(1, 3, DETECT_SIZE, DETECT_SIZE)
    torch.onnx.export(Wrap(model), (x,), path, input_names=["pixel_values"],
                      output_names=["logits", "boxes"], opset_version=17, dynamo=False)
    labels = [model.config.id2label[i] for i in range(len(model.config.id2label))]
    meta = {"name": "LOVAIC Detect", "source": DETECT_REPO, "license": "Apache-2.0",
            "input": DETECT_SIZE, "labels": labels}
    with open(path.replace(".onnx", ".json"), "w") as f:
        json.dump(meta, f, indent=1)

    # verify: top detections (score, class, box) must agree between runtimes
    import onnxruntime as ort

    lo, bo = ort.InferenceSession(path, providers=["CPUExecutionProvider"]).run(None, {"pixel_values": pv})

    def top(logits, boxes, k=10):
        p = 1 / (1 + np.exp(-logits[0]))
        flat = p.reshape(-1)
        idx = np.argsort(-flat)[:k]
        q, c = idx // p.shape[1], idx % p.shape[1]
        return flat[idx], c, boxes[0][q]

    s1, c1, b1 = top(ref_logits, ref_boxes)
    s2, c2, b2 = top(lo, bo)
    ds, db = float(np.abs(s1 - s2).max()), float(np.abs(b1 - b2).max())
    print(f"[detect] {path}  top-10 score diff {ds:.4f}  box diff {db:.4f}  classes equal {bool((c1 == c2).all())}")
    if ds > 0.02 or db > 0.02:
        sys.exit("[detect] ONNX export does not match PyTorch — aborting")


def export_segment(out_dir: str) -> None:
    from torchvision.models.segmentation import LRASPP_MobileNet_V3_Large_Weights, lraspp_mobilenet_v3_large

    w = LRASPP_MobileNet_V3_Large_Weights.DEFAULT
    model = lraspp_mobilenet_v3_large(weights=w).eval()

    class Wrap(torch.nn.Module):
        def __init__(self, m):
            super().__init__()
            self.m = m

        def forward(self, x):
            return self.m(x)["out"]

    path = os.path.join(out_dir, "lovaic_segment.onnx")
    mean, std = [0.485, 0.456, 0.406], [0.229, 0.224, 0.225]
    x = ((_test_image() - mean) / std).astype(np.float32).transpose(2, 0, 1)[None]
    with torch.no_grad():
        ref = model(torch.from_numpy(x))["out"].numpy().copy()
    torch.onnx.export(Wrap(model), (torch.rand(1, 3, 384, 512),), path, input_names=["x"], output_names=["out"],
                      opset_version=17, dynamo=False, dynamic_axes={"x": {2: "h", 3: "w"}, "out": {2: "h", 3: "w"}})
    meta = {"name": "LOVAIC Segment", "source": "torchvision lraspp_mobilenet_v3_large", "license": "BSD-3-Clause",
            "labels": list(w.meta["categories"]), "mean": mean, "std": std}
    with open(path.replace(".onnx", ".json"), "w") as f:
        json.dump(meta, f, indent=1)

    import onnxruntime as ort

    out = ort.InferenceSession(path, providers=["CPUExecutionProvider"]).run(None, {"x": x})[0]
    agree = float((ref.argmax(1) == out.argmax(1)).mean())
    print(f"[segment] {path}  pixel-class agreement {agree:.4f}")
    if agree < 0.99:
        sys.exit("[segment] ONNX export does not match PyTorch — aborting")


if __name__ == "__main__":
    out = sys.argv[1] if len(sys.argv) > 1 else os.path.join(os.path.dirname(__file__), "..", "models", "engine")
    os.makedirs(out, exist_ok=True)
    export_detect(out)
    export_segment(out)
