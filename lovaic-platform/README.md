# LOVAIC  Vision Intelligence Platform

> One vision engine, many missions. A demo-ready computer-vision product that turns
> CCTV / drone / satellite frames into real-time decisions — an **AI Intel City**
> for government and a **Vision Suite** for enterprise (Retail · BFSI · Manufacturing).

LOVAIC Like YOLO, a single detection engine powers many tasks. LOVAIC runs **real Vision
detection** on any frame you upload and interprets it per vertical, backed by live
analytics dashboards.

```
lovaic-platform/
├── backend/     FastAPI + YOLOv8 (real detection) + ResNet18 visual search + analytics
└── frontend/    Next.js 16 + Tailwind v4 — landing, two logins, portal dashboards
```

## Capabilities

**Government — AI Intel City**
- ♻️ Garbage & Plastic detection → waste-management actions
- 🚦 AI Traffic control → congestion scoring + signal suggestions
- 🧍 Queue management + appointment booking (recorded in system)
- 🛡️ Safety & Security → crowd density / anomaly alerts
- 🔎 **Lost & Found citizen portal** → post lost/found items, AI photo-search matches & notifies
- 🗑️ Smart dustbins → overflow + placement suggestions
- 📜 Scheme discovery → state + central welfare schemes
- 🌾 **Fasal Rakshak** (Rajasthan agri) → leaf-photo crop disease/pest diagnosis for bajra,
  mustard, guar & cumin, advice spoken in Marwari/Hindi, nearest KVK + dealer, farmer feedback
  loop, and a state outbreak early-warning dashboard. Farmer app standalone at `/fasal`.

**Enterprise — Vision Suite**
- 🛒 Retail intelligence → footfall, dwell, staff attention, shelf stock-out/expiry
- 🏦 BFSI branch monitoring → queue SLA + compliance
- 🏭 Manufacturing safety → zone/PPE monitoring

> "Real detection + simulated analytics": object detection is genuine (YOLOv8 / ResNet18);
> the time-series dashboards use deterministic simulated data so every module looks complete.

---

## Run it

### Option A — Docker (one command, recommended)

```bash
docker compose up --build
```

Open http://localhost:3000 (API on http://localhost:8000). The backend image bundles
OpenCV + ffmpeg; model weights download on first request. For a remote host, bake your
public API URL into the frontend build:

```bash
NEXT_PUBLIC_API_BASE=https://api.example.com docker compose up --build
```

### Option B — local dev

#### 1. Backend (CV engine) — port 8000

```bash
cd backend
python3 -m venv venv            # already created if you ran setup
./venv/bin/pip install -r requirements.txt
./venv/bin/uvicorn main:app --reload --port 8000
```

The first `/api/detect` call loads the LOVAIC Engine (ONNX, see below); compatibility-engine weights download on first use.

### 2. Frontend — port 3000

```bash
cd frontend
npm install
npm run dev
```

Open http://localhost:3000 → **Launch console** → pick **Government** or **Enterprise**.

Point the frontend at a different backend via `frontend/.env.local`:
```
NEXT_PUBLIC_API_BASE=http://localhost:8000
```

### One-shot

```bash
./run.sh          # starts backend + frontend together
```

### Option C — Azure (public URL, run from anywhere)

```bash
az login
./deploy/azure/deploy-azure.sh     # everything under resource group "rlai-lovaic"
```

Builds both images in the cloud (no local Docker needed) and deploys to Azure Container
Apps. See [deploy/azure/AZURE.md](deploy/azure/AZURE.md) for details & customisation.

---

## Live camera (real-time)

Every live module has a **Snapshot** and a **🔴 Live camera** tab:

- **My camera (webcam):** the browser captures your laptop/USB camera and sends frames
  to the engine a few times per second. Boxes are **interpolated at 60fps** so they glide
  smoothly, while detection is **throttled** (~3/sec) to stay light on the CPU. Runs
  entirely on your machine; just allow the camera permission.
- **Remote stream (RTSP / HLS / URL):** paste a camera feed and the backend pulls it,
  runs detection on every frame, and streams back an annotated view. Accepts:
  - `rtsp://<ip>:554/stream` — a temple / street / CCTV IP camera
  - `https://<host>/live/stream.m3u8` — an HLS feed
  - `http://<host>/video.mjpg` — an MJPEG feed
  - `/path/to/clip.mp4` — a local video file (loops, great for canned demos)
  - `0` — the server machine's own webcam
- **▶ Play sample street feed (no setup):** a bundled 9-second clip with real people + a
  bus, so the remote-stream experience works out-of-the-box with no camera/URL. Regenerate
  it any time with `./venv/bin/python make_sample.py`.
- **Footfall counting (line crossings):** tick "Count footfall" on a stream to enable
  per-feed object tracking + a virtual line — the feed shows a live **IN / OUT / NET**
  tally, e.g. people entering vs leaving a temple, store or gate.
- **Multi-camera wall** (`Camera Wall` in either portal): many live feeds on one screen,
  each analysed for its own mission, with **combined IN / OUT / NET** and total detections
  across every camera. Add feeds on the fly (sample clip, or real RTSP/HLS URLs). Each
  camera tracks independently, so counts never leak between feeds.

### Do I need a big GPU VM?
**No — for a demo a laptop is enough.** Detection runs on CPU at ~5–12 FPS for a single
stream, which looks smooth. You only need a GPU host when you scale to **many concurrent
cameras** or **high-FPS 24×7** production. To go faster later: use a GPU box, run the
heavier `yolov8s/m` weights, or process every Nth frame.

---

## LOVAIC Engine (default) and the compatibility engine

Every module runs on the **LOVAIC Engine** — licence-clean open models we package,
tune and orchestrate (`backend/app/engine.py`):

| Model | Built on | Licence | Job |
|-------|----------|---------|-----|
| **LOVAIC Detect** | D-FINE-N, run on ONNX Runtime | Apache-2.0 | Real-time detection, 80 classes (people, vehicles, crowd, queue, traffic) |
| **LOVAIC Segment** | LRASPP-MobileNetV3 + Detect boxes, ONNX | BSD-3 | Pixel masks → precise privacy blur |
| **LOVAIC Ground** | OmDet-Turbo | Apache-2.0 | Open-vocabulary: detect anything typed ("helmet, plastic bag") — PPE + garbage modes, `/api/ground` |
| **LOVAIC SLM** | SmolVLM | Apache-2.0 | Scene reasoning / Q&A |

**Accuracy safeguards** (`engine.ground_pipeline`) wrap every open-vocabulary request:
1. Known objects (the 80 COCO names — person, cow, bus…) go to LOVAIC Detect, which tells
   people from animals; only the rest goes to Ground.
2. Helmets / masks / vests count only when they sit on a detected person (head or torso
   region), at most one per person.
3. Plastic & litter: whole-image litter-scene check (CLIP); on a confirmed litter scene the
   lower half is also searched in tiles (more small items); elsewhere only very sure items.
4. A CLIP second opinion per box against look-alikes (hard hat vs cap/hair, plastic bag vs
   cloth/rocks/dust).

Traffic snapshots re-label vehicles for Indian roads (auto-rickshaw, taxi). Asking
`/api/detect` for `classes` outside the 80 COCO names routes to LOVAIC Ground. Lost & Found
matching uses DINOv2-small embeddings (instance-level: the *same* bag, not just *a* bag).

**Compatibility engine.** Ultralytics YOLOv8 (AGPL-3.0) is kept only for clients who ask for
it, shown in the UI as "Compatibility engine": send `engine=compat` on `/api/detect` or
`/api/stream`, pick it on the *Why LOVAIC* page (remembered per browser), or run the server
with `LOVAIC_ENGINE=yolo`. If a LOVAIC model
fails to load, the request falls back to YOLO instead of failing. `/api/compare` runs one
frame through both engines.

The Detect/Segment ONNX files are built and verified against PyTorch by
`backend/tools/export_engine.py` (the Docker build does this in a separate stage). For local
dev, run it once in an environment with `transformers==4.57.6 onnx onnxruntime torch torchvision`:

```bash
python backend/tools/export_engine.py backend/models/engine
```

Env: `LOVAIC_ENGINE` (lovaic|yolo), `LOVAIC_THREADS` (ONNX CPU threads), `LOVAIC_GROUND_WARMUP=0`
to load Ground lazily, `LOVAIC_ENGINE_DIR` (ONNX location).

## LOVAIC Agent (agentic layer)

`backend/app/agent.py`, `POST /api/agent/inspect`, the "🤖 LOVAIC Agent" tab in every module.
Each inspection runs an auditable loop on top of whichever engine is selected:
perceive → verify (gear must sit on a person; CLIP second opinion vs look-alikes) →
cross-check (the other engine's count) → decide (verified detections only) → act (incident
routed to the right department with an SLA and evidence frame) → explain (optional, LOVAIC
SLM) → learn (disagreements go to a review queue: future training data for LOVAIC's own
model). No external LLM is called.

The compatibility engine is Ultralytics YOLO26 (`yolo26s`, `yolo26s-seg`) with YOLOE-26
(open-vocabulary) for PPE. YOLOE text prompts need Ultralytics' CLIP fork (in
requirements; the Docker image installs `git` for it).

## Console sign-in

The portals need an email + password, checked by the backend (`backend/app/auth.py`, salted
PBKDF2 hashes, HMAC-signed 12 h tokens, rate-limited). A shared partner account is built in;
add more (e.g. an admin) without code changes:

```bash
python backend/tools/hash_password.py you@company.com "Your Name" admin   # prompts for password
LOVAIC_ACCOUNTS='<printed JSON>' ./deploy/azure/deploy-azure.sh            # stored as a Container App secret
```

`LOVAIC_AUTH_SECRET` keeps tokens valid across restarts (the deploy script creates it once).
The sign-in gates the web console; the detection API itself stays open for the demo.

## Swappable compatibility-engine models

The engine is model-agnostic — each vertical picks the best backbone, loaded lazily and
cached (`backend/app/vision.py`):

| Family | Default weight | Used by | Recognises |
|--------|----------------|---------|------------|
| `coco` | `yolo11s.pt` | traffic, queue, safety, retail | person, car, bus, truck, bottle… |
| `oiv7` | `yolov8n-oiv7.pt` (Open Images V7) | **garbage/plastic**, **PPE** | Plastic bag, Tin can, Waste container, **Helmet**… |

Counting is **word-boundary matcher-based**, so the same logic works across COCO, Open
Images and any custom vocabulary. Override any weight — or drop in your **own fine-tuned
model** — with env vars (no code change):

```bash
export LOVAIC_MODEL_COCO=yolo11m.pt              # bigger, more accurate COCO
export LOVAIC_MODEL_OIV7=path/to/open-images.pt
export LOVAIC_MODEL_CUSTOM=path/to/plastic-ppe-finetuned.pt   # wins for garbage & PPE modes
```

If a weight can't be downloaded/loaded (offline etc.), the engine **falls back to COCO
nano** automatically, so a demo never hard-fails.

### Train your own model

For production-grade plastic/PPE accuracy, fine-tune on a labelled dataset and plug the
result in — no code change:

```bash
cd backend
# 1. get a YOLO-format dataset (e.g. TACO litter, or a Roboflow PPE/plastic dataset),
#    edit datasets/plastic_ppe.example.yaml to point at it
./venv/bin/python train_custom.py --data datasets/plastic_ppe.example.yaml \
    --base yolov8n.pt --epochs 50 --imgsz 640 --name lovaic-custom
# 2. point the platform at the trained weight and restart the backend
export LOVAIC_MODEL_CUSTOM=runs/detect/lovaic-custom/weights/best.pt
```

Training is compute-heavy — a GPU is strongly recommended. `train_custom.py` lists free,
YOLO-exportable datasets to start from.

---

## Demo tips
- *Waste* → click the **Garbage heap** sample (LOVAIC Ground + litter-scene check), then type your own items in *Find any waste type*.
- Upload a **traffic junction** photo in *Traffic*, a **crowd** photo in *Safety*.
- In *Lost & Found*: post a "found" item photo, then post a similar "lost" photo — watch AI match them.
- In *Manufacturing*: use the **Live camera** on people — it reports **PPE (helmet) compliance %**.
- Fastest way to show live video: *Traffic* → Live camera → **Play sample street feed**.
- Every module shows the annotated frame + counts + recommended actions.

## Notes
- Detection is real; the time-series dashboards are deterministic simulated data (by design).
- LOVAIC Ground is zero-shot: great for day-one demos, but production accuracy for a fixed
  vocabulary comes from fine-tuning on the client's own footage.
- Console sign-in is email + password (see *Console sign-in*); add SSO and API-level auth for production.
