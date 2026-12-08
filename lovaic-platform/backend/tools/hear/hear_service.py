"""
SilicoScreen - HeAR acoustic service (RLAI)

Runs Google's HeAR (Health Acoustic Representations) model and returns
512-d embeddings for 2-second, 16 kHz cough clips sent by the SilicoScreen
field app. If a trained classifier (classifier.joblib) is present, it also
returns a silicosis-risk probability.

Setup (needs Hugging Face access to google/hear - accept the terms on its model page):
    pip install fastapi uvicorn "tensorflow>=2.15" huggingface_hub numpy scikit-learn joblib soundfile
    huggingface-cli login
    uvicorn hear_service:app --host 0.0.0.0 --port 8000

Then in the app: Camp dashboard -> Settings -> HeAR server address = http://<this-machine>:8000
"""
import os
import numpy as np
from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware
from pydantic import BaseModel

CLIP = 32000  # 2 s at 16 kHz, HeAR's input size

app = FastAPI(title="SilicoScreen HeAR service")
app.add_middleware(CORSMiddleware, allow_origins=["*"], allow_methods=["*"], allow_headers=["*"])

_model = None
_clf = None


def model():
    global _model
    if _model is None:
        from huggingface_hub import snapshot_download
        import tensorflow as tf
        path = snapshot_download("google/hear")
        _model = tf.saved_model.load(path).signatures["serving_default"]
    return _model


def classifier():
    global _clf
    if _clf is None and os.path.exists("classifier.joblib"):
        import joblib
        _clf = joblib.load("classifier.joblib")
    return _clf


def embed(clips: np.ndarray) -> np.ndarray:
    import tensorflow as tf
    out = model()(x=tf.constant(clips, dtype=tf.float32))
    return next(iter(out.values())).numpy()  # (n, 512)


def fit_len(c):
    c = np.asarray(c, dtype=np.float32)[:CLIP]
    return np.pad(c, (0, CLIP - len(c)))


class Req(BaseModel):
    sample_rate: int = 16000
    clips: list[list[float]]


@app.get("/health")
def health():
    return {"ok": True, "classifier": os.path.exists("classifier.joblib")}


@app.post("/predict")
def predict(req: Req):
    if req.sample_rate != 16000:
        return {"error": "send 16 kHz audio"}
    X = np.stack([fit_len(c) for c in req.clips])
    E = embed(X)
    res = {"n_clips": int(E.shape[0]), "dim": int(E.shape[1])}
    clf = classifier()
    if clf is not None:
        p = clf.predict_proba(E)[:, 1]
        res["probability"] = float(p.mean())
        res["per_clip"] = [float(v) for v in p]
    return res
