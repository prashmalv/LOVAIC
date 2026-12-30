"""
LOVAIC Vision Intelligence Platform — CV backend.

One engine, many verticals: the LOVAIC Engine (Detect / Segment / Ground,
Apache-2.0 / BSD-3) by default, with YOLOv8 kept as a backup a request can ask
for (engine=yolo). Real detection on uploaded frames + Lost & Found visual
search + simulated analytics for the dashboards.

Run:  uvicorn main:app --reload --port 8000
"""
from __future__ import annotations

import os
import subprocess
import sys
import threading
import time

import cv2
import numpy as np
from fastapi import FastAPI, File, Form, Request, UploadFile
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import StreamingResponse

from app import analytics, lostfound, vision
from app import engine as lovaic_engine

app = FastAPI(title="LOVAIC Vision Intelligence API", version="1.0.0")

app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],  # demo: open. Lock down for production.
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)

VALID_MODES = {"general", "garbage", "traffic", "queue", "safety", "retail", "ppe"}

# Bundled demo clip so the "remote stream" experience works with zero setup.
SAMPLE_FEED = os.path.join(os.path.dirname(__file__), "storage", "sample_feed.mp4")


@app.on_event("startup")
def _startup():
    # Generate the bundled demo clip on first boot (no-op if it already exists).
    import make_sample

    make_sample.ensure()

    # The warm-up threads below all import transformers at once; its lazy module
    # loader is not thread-safe ("cannot import name AutoProcessor"), so import
    # the pieces they need once, here, before any thread starts.
    try:
        from transformers import AutoProcessor, CLIPModel, CLIPProcessor  # noqa: F401
    except Exception as e:  # noqa: BLE001
        print(f"[startup] transformers pre-import failed: {e}", flush=True)

    # LOVAIC Engine: load Detect + Segment (+ Ground) in the background.
    if os.getenv("LOVAIC_ENGINE_WARMUP", "1") != "0":
        lovaic_engine.warmup(ground=os.getenv("LOVAIC_GROUND_WARMUP", "1") != "0")

    # Fasal Rakshak: pre-load the crop-diagnosis vision model in the background.
    if os.getenv("LOVAIC_AGRI_WARMUP", "1") != "0":
        from app import agri
        agri.warmup()

    # Silicosis screening: pre-load the chest X-ray models (BiomedCLIP + DenseNet).
    if os.getenv("LOVAIC_SILICOSIS_WARMUP", "1") != "0":
        from app import silicosis
        silicosis.warmup()

    # YouTube cookies (base64) → write to a file so yt-dlp can auth past the
    # datacenter bot-check. Provided via the YT_COOKIES_B64 secret on the host.
    b64 = os.getenv("YT_COOKIES_B64")
    if b64:
        try:
            import base64

            path = "/tmp/yt_cookies.txt"
            with open(path, "wb") as f:
                f.write(base64.b64decode(b64))
            os.environ["YT_COOKIES"] = path
            print("[startup] YouTube cookies loaded", flush=True)
        except Exception as e:  # noqa: BLE001
            print(f"[startup] cookies load failed: {e}", flush=True)


@app.get("/health")
def health():
    return {"status": "ok", "engine": lovaic_engine.resolve(None), "modes": sorted(VALID_MODES)}


# --- Console sign-in ----------------------------------------------------------

@app.post("/api/auth/login")
async def auth_login(request: Request):
    from app import auth

    try:
        body = await request.json()
    except Exception:  # noqa: BLE001
        body = {}
    ip = (request.headers.get("x-forwarded-for") or (request.client.host if request.client else "?")).split(",")[0].strip()
    return auth.login(str(body.get("email", "")), str(body.get("password", "")), ip)


@app.get("/api/auth/verify")
def auth_verify(token: str = ""):
    from app import auth

    p = auth.verify(token)
    return {"ok": bool(p), **(p or {})}


# --- LOVAIC Agent (perceive → verify → cross-check → decide → act → learn) -------

@app.post("/api/agent/inspect")
async def agent_inspect(
    file: UploadFile = File(...),
    mode: str = Form("general"),
    engine: str = Form(""),
    explain: bool = Form(False),
    camera: str = Form("Uploaded frame"),
):
    from fastapi import HTTPException
    from app import agent
    if mode not in VALID_MODES:
        mode = "general"
    raw = await file.read()
    if len(raw) > 15 * 1024 * 1024:
        raise HTTPException(413, "image too large")
    return agent.inspect(raw, mode=mode, engine=engine or None, explain=explain, camera=camera[:80])


@app.get("/api/agent/incidents")
def agent_incidents():
    from app import agent
    return {"incidents": agent.incidents()}


@app.get("/api/agent/review-queue")
def agent_review():
    from app import agent
    return agent.review_queue()


@app.get("/api/agent/evidence/{iid}")
def agent_evidence(iid: str):
    from fastapi import HTTPException
    from fastapi.responses import FileResponse
    from app import agent
    p = agent.evidence_path(iid)
    if not p:
        raise HTTPException(404, "not found")
    return FileResponse(p, media_type="image/jpeg")


@app.get("/api/engine")
def engine_info():
    """The LOVAIC model family, licences and load status (+ the YOLO backup)."""
    return lovaic_engine.catalogue()


@app.post("/api/ground")
async def ground(
    file: UploadFile = File(...),
    prompts: str = Form(...),
    conf: float = Form(0.3),
    seg: bool = Form(False),
    privacy: bool = Form(False),
):
    """LOVAIC Ground — open-vocabulary detection. `prompts` = comma-separated
    things to find ("helmet, plastic bag, stray cow"); no training needed."""
    raw = await file.read()
    if len(raw) > 15 * 1024 * 1024:
        return {"error": "Image too large (max 15 MB)."}
    items = [p.strip() for p in prompts.split(",") if p.strip()]
    if not items:
        return {"error": "Type at least one thing to find."}
    conf = min(0.9, max(0.15, conf))
    return vision.ground(raw, items, conf=conf, seg=seg, privacy=privacy)


@app.post("/api/compare")
async def compare(file: UploadFile = File(...), mode: str = Form("general"), conf: float = Form(0.35)):
    """Run the same image through the LOVAIC Engine and the YOLO backup."""
    if mode not in VALID_MODES:
        mode = "general"
    raw = await file.read()
    return vision.compare(raw, mode=mode, conf=conf)


@app.post("/api/detect")
async def detect(
    file: UploadFile = File(...),
    mode: str = Form("general"),
    conf: float = Form(0.35),
    seg: bool = Form(False),
    privacy: bool = Form(False),
    classes: str = Form(""),
    gender: bool = Form(False),
    engine: str = Form(""),
):
    """Run real Vision detection and interpret it for the given vertical.

    seg=true → pixel-level instance segmentation; privacy=true → blur people;
    classes = comma-separated class whitelist (default: per-mode);
    gender=true → estimate male/female on detected faces;
    engine = "lovaic" (default) | "yolo" (backup, on client request).
    """
    if mode not in VALID_MODES:
        mode = "general"
    raw = await file.read()
    cls = [c.strip().lower() for c in classes.split(",") if c.strip()] or None
    return vision.detect(raw, mode=mode, conf=conf, seg=seg, privacy=privacy, classes=cls,
                         gender=gender, engine=engine or None)


# --- Live camera / video stream (RTSP · HLS · HTTP-MJPEG · file · webcam) ---

def _error_frame(text: str) -> bytes:
    import numpy as np

    img = (np.ones((360, 640, 3), dtype="uint8") * 18)
    cv2.putText(img, "Stream unavailable", (40, 170), cv2.FONT_HERSHEY_SIMPLEX,
                0.9, (114, 92, 255), 2, cv2.LINE_AA)
    cv2.putText(img, text[:60], (40, 210), cv2.FONT_HERSHEY_SIMPLEX,
                0.5, (200, 200, 200), 1, cv2.LINE_AA)
    ok, buf = cv2.imencode(".jpg", img)
    return buf.tobytes()


# Live per-feed stats for the multi-camera wall (fid -> latest snapshot).
STREAM_STATS: dict[str, dict] = {}

# Cumulative crowd heatmap grids per feed (fid -> HxW float accumulator).
HEATMAP: dict[str, "np.ndarray"] = {}
H_ROWS, H_COLS = 36, 64

# Serialize + cache YouTube resolves: opening several feeds at once would fire
# concurrent yt-dlp calls and get rate-limited (so only the first feed streams).
_RESOLVE_LOCK = threading.Lock()
_RESOLVE_CACHE: dict[str, tuple[str, float]] = {}
_RESOLVE_TTL = 180.0


def _resolve_source(src: str) -> str:
    """Resolve web page URLs (YouTube live, etc.) to a direct video stream URL.

    Runs yt-dlp on THIS host so the extracted (often IP-locked) URL is fetched
    from the same IP that resolved it. Resolves are serialized + cached so
    opening multiple feeds together doesn't trigger YouTube rate-limiting.
    """
    if "youtube.com/" in src or "youtu.be/" in src:
        hit = _RESOLVE_CACHE.get(src)
        if hit and hit[1] > time.time():
            return hit[0]
        with _RESOLVE_LOCK:
            hit = _RESOLVE_CACHE.get(src)
            if hit and hit[1] > time.time():
                return hit[0]
            return _resolve_youtube(src)
    return src


def _resolve_youtube(src: str) -> str:
    if True:  # noqa: SIM102 (keeps original block indentation)
        try:
            # Call yt-dlp via the current interpreter so it works whether it's
            # installed in a venv (dev) or system site-packages (container).
            # Alternate player clients help dodge YouTube's datacenter-IP bot
            # check; optional cookies file (mounted/env) helps further.
            cmd = [sys.executable, "-m", "yt_dlp", "--no-warnings",
                   # web clients pass the datacenter bot-check WITH cookies; Deno
                   # (installed in the image) solves the nsig/player JS challenge.
                   "--extractor-args",
                   "youtube:player_client=default,web_safari,web",
                   # robust: best video <=480p (any codec/format id), then fallbacks
                   "-f", "bv*[height<=480]/b[height<=480]/b", "-g", src]
            cookies = os.getenv("YT_COOKIES")
            if cookies and os.path.exists(cookies):
                cmd[3:3] = ["--cookies", cookies]
            proxy = os.getenv("YT_PROXY")
            if proxy:
                # Route extraction through a residential/ISP proxy so YouTube
                # sees a non-datacenter IP (defeats the cloud bot-check).
                cmd[3:3] = ["--proxy", proxy]
            out = subprocess.run(cmd, capture_output=True, text=True, timeout=60)
            for line in out.stdout.strip().splitlines():
                if line.startswith("http"):
                    _RESOLVE_CACHE[src] = (line, time.time() + _RESOLVE_TTL)
                    return line
            print(f"[resolve] yt-dlp could not resolve {src}: "
                  f"{(out.stderr or '').strip()[:400]}", flush=True)
        except Exception as e:
            print(f"[resolve] yt-dlp error: {e}", flush=True)
    return src


FF_W, FF_H = 640, 360  # fixed decode size for the ffmpeg pipe


def _ffmpeg_proc(url: str) -> subprocess.Popen:
    """Decode any network stream to raw BGR frames using SYSTEM ffmpeg.

    OpenCV's bundled ffmpeg in the headless wheel can't open remote HTTPS/HLS
    on the server; the system ffmpeg (TLS-enabled) can — so remote sources go
    through this pipe instead of cv2.VideoCapture.
    """
    cmd = ["ffmpeg", "-hide_banner", "-loglevel", "error"]
    if url.startswith("rtsp"):
        # RTSP demuxers reject -rw_timeout (that's an HTTP/TCP I/O option); the
        # correct socket-read timeout for RTSP is -timeout (microseconds). Using
        # -rw_timeout here makes ffmpeg exit with "Option not found" → the feed
        # shows "stream unavailable" even though the camera is fine.
        cmd += ["-rtsp_transport", "tcp", "-timeout", "20000000"]
    else:
        cmd += ["-rw_timeout", "20000000"]
    cmd += ["-i", url,
            "-an", "-f", "rawvideo", "-pix_fmt", "bgr24",
            "-vf", f"scale={FF_W}:{FF_H}", "-"]
    env = os.environ.copy()
    # googlevideo segments are IP-locked to whoever resolved them, so when a
    # proxy is used for YouTube extraction, fetch the media through it too.
    proxy = os.getenv("YT_PROXY")
    if proxy and ("googlevideo" in url or "youtube" in url):
        env["http_proxy"] = env["https_proxy"] = proxy
    return subprocess.Popen(cmd, stdout=subprocess.PIPE, stderr=subprocess.DEVNULL,
                            bufsize=FF_W * FF_H * 3 * 4, env=env)


def _mjpeg(src: str, mode: str, conf: float, count: bool, line: str,
          fid: str | None, seg: bool, privacy: bool, classes: list[str] | None = None,
          line_pos: float = 0.5, roi: tuple[float, float, float, float] | None = None,
          gender: bool = False, engine: str | None = None):
    """Generator yielding annotated MJPEG frames from any source (file/webcam/URL)."""
    boundary = b"--frame\r\nContent-Type: image/jpeg\r\n\r\n"
    resolved = _resolve_source(src)
    is_webcam = resolved.isdigit()
    is_file = os.path.exists(resolved)
    is_remote = not is_webcam and not is_file

    counter = vision.LineCounter(line, line_pos) if count else None
    tracker = vision.SimpleTracker() if count else None

    def crop(frame):
        # detect only inside the ROI window (normalized x1,y1,x2,y2)
        if not roi:
            return frame
        h, w = frame.shape[:2]
        x1, y1, x2, y2 = roi
        cx1, cy1, cx2, cy2 = int(x1 * w), int(y1 * h), int(x2 * w), int(y2 * h)
        cx1, cy1 = max(0, cx1), max(0, cy1)
        cx2, cy2 = min(w, cx2), min(h, cy2)
        if cx2 - cx1 < 8 or cy2 - cy1 < 8:
            return frame
        return frame[cy1:cy2, cx1:cx2]

    def render(frame):
        frame = crop(frame)
        if counter is not None and tracker is not None:
            annotated, counts, cents = vision.annotate_tracked(frame, mode, counter, tracker,
                                                               conf=conf, privacy=privacy,
                                                               classes=classes, gender=gender,
                                                               engine=engine)
            if fid:
                sm = vision.stampede_metrics(vision.person_count(counts))
                STREAM_STATS[fid] = {
                    "mode": mode, "in": counter.in_count, "out": counter.out_count,
                    "net": counter.in_count - counter.out_count, "counts": counts,
                    "persons": sm["persons"], "risk_score": sm["risk_score"],
                    "risk_level": sm["risk_level"],
                }
                # accumulate crowd heatmap (cumulative dwell grid)
                grid = HEATMAP.setdefault(fid, np.zeros((H_ROWS, H_COLS), dtype="float32"))
                for cx, cy in cents:
                    grid[min(H_ROWS - 1, int(cy * H_ROWS)), min(H_COLS - 1, int(cx * H_COLS))] += 1
        else:
            annotated = vision.annotate_frame(frame, mode=mode, conf=conf,
                                              seg=seg, privacy=privacy, classes=classes,
                                              gender=gender, engine=engine)
        ok2, buf = cv2.imencode(".jpg", annotated, [cv2.IMWRITE_JPEG_QUALITY, 70])
        return (boundary + buf.tobytes() + b"\r\n") if ok2 else None

    state = {"frame": None, "stop": False}

    # --- Remote URL (RTSP/HLS/HTTP, incl. resolved YouTube): system ffmpeg pipe ---
    if is_remote:
        proc = _ffmpeg_proc(resolved)
        fbytes = FF_W * FF_H * 3

        def reader():
            while not state["stop"]:
                raw = proc.stdout.read(fbytes)
                if not raw or len(raw) < fbytes:
                    break  # EOF / stream error
                state["frame"] = np.frombuffer(raw, np.uint8).reshape(FF_H, FF_W, 3).copy()

        th = threading.Thread(target=reader, daemon=True)
        th.start()
        got_any = False
        waited = 0
        try:
            while True:
                f = state["frame"]
                if f is None:
                    if not th.is_alive():
                        break
                    waited += 1
                    if waited > 500:  # ~25s with no frame → give up
                        break
                    time.sleep(0.05)
                    continue
                got_any = True
                waited = 0
                state["frame"] = None
                chunk = render(f)
                if chunk:
                    yield chunk
            if not got_any:
                yield boundary + _error_frame(f"Could not open: {src}") + b"\r\n"
        finally:
            state["stop"] = True
            try:
                proc.kill()
            except Exception:
                pass
            if fid:
                STREAM_STATS.pop(fid, None)
        return

    # --- Local file / webcam: OpenCV (works fine for these) ---
    cap = cv2.VideoCapture(int(resolved) if is_webcam else resolved)
    if not cap.isOpened():
        yield boundary + _error_frame(f"Could not open: {src}") + b"\r\n"
        return
    try:
        if is_file:
            # Local clip: play every frame in order, loop at the end.
            fails = 0
            while True:
                ok, frame = cap.read()
                if not ok:
                    cap.set(cv2.CAP_PROP_POS_FRAMES, 0)
                    ok, frame = cap.read()
                    if not ok:
                        fails += 1
                        if fails > 60:
                            break
                        time.sleep(0.2)
                        continue
                fails = 0
                chunk = render(frame)
                if chunk:
                    yield chunk
        else:
            # Webcam: reader thread keeps the latest frame; process at our pace.
            def reader():
                miss = 0
                while not state["stop"]:
                    ok, f = cap.read()
                    if not ok:
                        miss += 1
                        if miss > 250:
                            break
                        time.sleep(0.03)
                        continue
                    miss = 0
                    state["frame"] = f
                    time.sleep(0.08)
            th = threading.Thread(target=reader, daemon=True)
            th.start()
            waited = 0
            while True:
                f = state["frame"]
                if f is None:
                    if not th.is_alive():
                        break
                    waited += 1
                    if waited > 400:
                        break
                    time.sleep(0.05)
                    continue
                waited = 0
                state["frame"] = None
                chunk = render(f)
                if chunk:
                    yield chunk
    finally:
        state["stop"] = True
        cap.release()
        if fid:
            STREAM_STATS.pop(fid, None)


@app.get("/api/stream")
def stream(src: str, mode: str = "general", conf: float = 0.35,
           count: bool = False, line: str = "horizontal", fid: str | None = None,
           seg: bool = False, privacy: bool = False, classes: str = "",
           line_pos: float = 0.5, roi: str = "", gender: bool = False, engine: str = ""):
    """Pull a live stream (or looping video/webcam) and return annotated MJPEG.

    `src` may be an RTSP/HLS/HTTP video URL, a local file path, or a webcam
    index (e.g. "0" = the server's own camera). Runs on CPU — fine for a
    single-stream demo; use a GPU host for many concurrent feeds.

    Set `count=true` for footfall line-crossing counting (IN/OUT/NET) with
    `line` = "horizontal"|"vertical". Pass a `fid` to publish live per-feed
    stats to /api/stream-stats. `classes` (comma-separated) restricts detection
    (e.g. "person,dog,cat"); default is the per-mode whitelist. `engine` =
    "lovaic" (default) | "yolo" (backup).
    """
    if mode not in VALID_MODES:
        mode = "general"
    if src == "sample":
        src = SAMPLE_FEED
    if line not in ("horizontal", "vertical"):
        line = "horizontal"
    cls = [c.strip().lower() for c in classes.split(",") if c.strip()] or None
    roi_t = None
    if roi:
        try:
            vals = [float(v) for v in roi.split(",")]
            if len(vals) == 4:
                roi_t = (min(vals[0], vals[2]), min(vals[1], vals[3]),
                         max(vals[0], vals[2]), max(vals[1], vals[3]))
        except ValueError:
            roi_t = None
    return StreamingResponse(
        _mjpeg(src, mode, conf, count, line, fid, seg, privacy, cls, line_pos, roi_t, gender,
               engine or None),
        media_type="multipart/x-mixed-replace; boundary=frame",
    )


@app.get("/api/stream-stats")
def stream_stats(fids: str = ""):
    """Return live per-feed + combined counts for the given comma-separated fids."""
    wanted = [f for f in fids.split(",") if f]
    feeds = {f: STREAM_STATS.get(f) for f in wanted}
    total_in = total_out = total_persons = max_risk = 0
    objects: dict[str, int] = {}
    for snap in feeds.values():
        if not snap:
            continue
        total_in += snap.get("in", 0)
        total_out += snap.get("out", 0)
        total_persons += snap.get("persons", 0)
        max_risk = max(max_risk, snap.get("risk_score", 0))
        for k, v in snap.get("counts", {}).items():
            objects[k] = objects.get(k, 0) + v
    return {
        "feeds": feeds,
        "combined": {"in": total_in, "out": total_out, "net": total_in - total_out,
                     "persons": total_persons, "max_risk": max_risk, "objects": objects},
    }


@app.post("/api/heatmap/reset")
def heatmap_reset(fids: str = ""):
    """Zero the heatmap accumulators for the given feeds (call at record start)."""
    for f in fids.split(","):
        HEATMAP.pop(f, None)
    return {"reset": [f for f in fids.split(",") if f]}


@app.get("/api/heatmap")
def heatmap(fid: str):
    """Render a feed's cumulative crowd heatmap as a colored PNG."""
    import numpy as np
    from fastapi.responses import Response

    grid = HEATMAP.get(fid)
    if grid is None or grid.max() <= 0:
        img = np.zeros((H_ROWS * 12, H_COLS * 12, 3), dtype="uint8")
    else:
        norm = (grid / grid.max() * 255).astype("uint8")
        norm = cv2.GaussianBlur(norm, (0, 0), 0.8)
        big = cv2.resize(norm, (H_COLS * 12, H_ROWS * 12), interpolation=cv2.INTER_CUBIC)
        img = cv2.applyColorMap(big, cv2.COLORMAP_JET)
    ok, buf = cv2.imencode(".png", img)
    return Response(content=buf.tobytes(), media_type="image/png")


# --- LOVAIC SLM (sovereign vision-language model) ---------------------------

def _grab_one_frame(src: str):
    """Grab a single frame from any source for one-off VLM analysis."""
    resolved = _resolve_source(src)
    cap = cv2.VideoCapture(int(resolved) if resolved.isdigit() else resolved)
    if not cap.isOpened():
        return None
    frame = None
    for _ in range(8):  # skip initial buffer, keep the freshest frame
        ok, f = cap.read()
        if ok and f is not None:
            frame = f
    cap.release()
    return frame


@app.post("/api/vlm")
async def vlm_analyze(file: UploadFile = File(...), prompt: str = Form(""),
                      tier: str = Form("lite")):
    """Analyze an uploaded frame with LOVAIC SLM (SmolVLM)."""
    from app import vlm

    raw = await file.read()
    p = prompt.strip() or vlm.PROMPTS["general"]
    try:
        text = vlm.analyze(raw, p, "pro" if tier == "pro" else "lite")
        return {"text": text, "tier": tier}
    except Exception as e:  # noqa: BLE001
        return {"text": f"LOVAIC SLM is not available on this host: {e}", "error": True}


@app.get("/api/vlm-frame")
def vlm_frame(src: str, prompt: str = "", tier: str = "lite", mode: str = "general"):
    """Grab one frame from a live source and analyze it with LOVAIC SLM."""
    from app import vlm

    if src == "sample":
        src = SAMPLE_FEED
    frame = _grab_one_frame(src)
    if frame is None:
        return {"text": "Could not grab a frame from this source.", "error": True}
    _, buf = cv2.imencode(".jpg", frame)
    p = prompt.strip() or vlm.PROMPTS.get(mode, vlm.PROMPTS["general"])
    try:
        text = vlm.analyze(buf.tobytes(), p, "pro" if tier == "pro" else "lite")
        return {"text": text, "tier": tier}
    except Exception as e:  # noqa: BLE001
        return {"text": f"LOVAIC SLM is not available on this host: {e}", "error": True}


# --- Lost & Found citizen portal -------------------------------------------

@app.post("/api/lostfound/report")
async def lostfound_report(
    file: UploadFile = File(...),
    kind: str = Form(...),  # "lost" | "found"
    title: str = Form(...),
    description: str = Form(""),
    category: str = Form("other"),
    location: str = Form(""),
    contact: str = Form(""),
):
    kind = "found" if kind == "found" else "lost"
    raw = await file.read()
    return lostfound.add_item(kind, raw, title, description, category, location, contact)


@app.get("/api/lostfound/items")
def lostfound_items(kind: str | None = None):
    return {"items": lostfound.list_items(kind)}


@app.post("/api/lostfound/search")
async def lostfound_search(
    file: UploadFile = File(...),
    kind: str | None = Form(None),
):
    raw = await file.read()
    return {"results": lostfound.search_by_photo(raw, kind=kind)}


# --- Analytics / reference data --------------------------------------------

@app.get("/api/analytics/{module}")
def analytics_module(module: str):
    return analytics.module_summary(module)


@app.get("/api/shelf")
def shelf():
    return {"alerts": analytics.shelf_alerts()}


@app.get("/api/dustbins")
def dustbins():
    return analytics.dustbin_network()




# --- NVR / IP-camera discovery --------------------------------------------
@app.post("/api/discover")
def discover_cameras(
    host: str = Form(...),
    user: str = Form(""),
    pwd: str = Form(""),
    rtsp_port: int = Form(554),
    channels: int = Form(16),
    vendor: str = Form("dahua"),
    sub: int = Form(0),
):
    """Enumerate live channels on an NVR/camera and return connectable RTSP URLs."""
    from app import discover
    return discover.discover(host, user=user, pwd=pwd, rtsp_port=rtsp_port,
                             channels=channels, vendor=vendor, sub=sub)


# --- Yum! India: POS Intelligence + Store Performance Copilot --------------
@app.get("/api/yum/insights")
def yum_insights():
    from app import yum
    return yum.insights()


@app.get("/api/yum/copilot")
def yum_copilot(q: str = ""):
    from app import yum
    return yum.copilot(q)


# --- Fasal Rakshak: AI crop disease & pest advisor (Rajasthan) -------------
@app.get("/api/agri/meta")
def agri_meta():
    from app import agri
    return agri.meta()


@app.post("/api/agri/diagnose")
async def agri_diagnose(
    file: UploadFile = File(...),
    crop: str = Form("sarson"),
    district: str = Form("Nagaur"),
    lat: float | None = Form(None),
    lon: float | None = Form(None),
):
    from app import agri
    raw = await file.read()
    return agri.diagnose(raw, crop, district, lat, lon)


@app.post("/api/agri/feedback")
def agri_feedback(report_id: str = Form(...), correct: bool = Form(...),
                  correct_label: str | None = Form(None)):
    from app import agri
    return agri.feedback(report_id, correct, correct_label)


@app.get("/api/agri/ask")
def agri_ask(q: str = "", crop: str | None = None):
    from app import agri
    return agri.ask(q, crop)


@app.get("/api/agri/dashboard")
def agri_dashboard():
    from app import agri
    return agri.dashboard()


@app.get("/api/agri/image/{report_id}")
def agri_image(report_id: str):
    from fastapi import HTTPException
    from fastapi.responses import FileResponse
    from app import agri
    p = agri.image_path(report_id)
    if not p:
        raise HTTPException(404, "not found")
    return FileResponse(p, media_type="image/jpeg")


# --- Silicosis Screening & Prevention (Rajasthan stone-mining workers) ------
@app.get("/api/silicosis/meta")
def silicosis_meta():
    from app import silicosis
    return silicosis.meta()


@app.post("/api/silicosis/xray")
async def silicosis_xray(
    file: UploadFile = File(...),
    district: str = Form("Jodhpur"),
    occupation: str = Form("sandstone_mining"),
    years: str = Form(""),
    mask: str = Form("sometimes"),
    symptoms: str = Form(""),
    fev1_fvc: str = Form(""),
    fvc_pct: str = Form(""),
    sample: str | None = Form(None),
):
    from fastapi import HTTPException
    from app import silicosis
    raw = await file.read()
    if len(raw) > 15 * 1024 * 1024:
        raise HTTPException(413, "image too large")
    clinical = {"occupation": occupation, "years": years, "mask": mask,
                "symptoms": [s for s in symptoms.split(",") if s],
                "fev1_fvc": fev1_fvc, "fvc_pct": fvc_pct}
    try:
        return silicosis.analyze_xray(raw, clinical, district, sample)
    except Exception as e:  # noqa: BLE001 — unreadable image etc.
        raise HTTPException(400, f"could not analyse image: {e}")


@app.post("/api/silicosis/worksite")
async def silicosis_worksite(file: UploadFile = File(...)):
    from fastapi import HTTPException
    from app import silicosis
    raw = await file.read()
    try:
        return silicosis.analyze_worksite(raw)
    except Exception as e:  # noqa: BLE001
        raise HTTPException(400, f"could not analyse image: {e}")


@app.get("/api/silicosis/dashboard")
def silicosis_dashboard():
    from app import silicosis
    return silicosis.dashboard()


# --- SilicoScreen field-camp triage (6-step pipeline) --------------------------

@app.get("/api/silicosis/field/meta")
def field_meta():
    from app import silico_field
    return silico_field.meta()


@app.post("/api/silicosis/field/score")
async def field_score(request: Request):
    """Live risk score for a record being entered (nothing is saved)."""
    from app import silico_field
    r = await request.json()
    sp = silico_field.spiro_eval(r)
    return {"result": silico_field.score(r), "spiro": sp, "predicted": silico_field.predicted(r),
            "history": [{"id": x["id"], "date": x.get("date"), "name": x.get("name"), "score": x["result"]["score"],
                         "tier": x["result"]["tier"]} for x in silico_field.history(r, silico_field.records())]}


@app.get("/api/silicosis/field/records")
def field_records():
    from app import silico_field
    return {"records": silico_field.records()}


@app.post("/api/silicosis/field/records")
async def field_save(request: Request):
    from app import silico_field
    return silico_field.upsert(await request.json())


@app.post("/api/silicosis/field/sync")
async def field_sync(request: Request):
    """Batch upload from the SilicoScreen offline field app (same record format)."""
    from app import silico_field
    body = await request.json()
    return silico_field.sync(body if isinstance(body, list) else body.get("records", []))


@app.post("/api/silicosis/field/asha")
async def field_asha(request: Request):
    from fastapi import HTTPException
    from app import silico_field
    b = await request.json()
    r = silico_field.set_asha(str(b.get("id", "")), str(b.get("status", "")))
    if not r:
        raise HTTPException(400, "unknown record or status")
    return r


@app.get("/api/silicosis/field/asha-payload")
def field_asha_payload():
    from app import silico_field
    return silico_field.asha_payload()


@app.post("/api/silicosis/field/board")
async def field_board(
    id: str = Form(...),
    ilo: str = Form("0/0"),
    lo: str = Form("None"),
    naat: str = Form("nd"),
    tbx: bool = Form(False),
    file: UploadFile | None = File(None),
):
    """Step 6: radiologist reading (+ optional X-ray → LOVAIC X-ray AI second reader)."""
    from fastapi import HTTPException
    from app import silico_field, silicosis
    rec = next((r for r in silico_field.records() if r["id"] == id), None)
    if not rec:
        raise HTTPException(404, "record not found")
    ai = None
    if file is not None:
        raw = await file.read()
        if raw:
            if len(raw) > 15 * 1024 * 1024:
                raise HTTPException(413, "image too large")
            try:
                ai = silicosis.analyze_xray(raw, silico_field.xray_clinical(rec), "Jodhpur", None)
            except Exception as e:  # noqa: BLE001
                raise HTTPException(400, f"could not analyse X-ray: {e}")
            if ai.get("status") != "ok":
                ai = None
    ilo = ilo if ilo in {"0/0", "0/1", "1/0", "1/1", "1/2", "2/1", "2/2", "2/3", "3/2", "3/3", "3/+"} else "0/0"
    lo = lo if lo in {"None", "A", "B", "C"} else "None"
    naat = naat if naat in {"nd", "neg", "pos"} else "nd"
    r = silico_field.board_decision(id, ilo, lo, naat, tbx, ai)
    return {"record": r, "xray_ai": ai}


@app.get("/api/silicosis/field/dashboard")
def field_dashboard():
    from app import silico_field
    return silico_field.dashboard()


@app.post("/api/silicosis/field/demo")
async def field_demo(request: Request):
    from app import silico_field
    act = (await request.json()).get("action")
    if act == "clear":
        return {"removed": silico_field.clear_demo()}
    if act == "reseed":
        return {"records": silico_field.reseed()}
    return {"error": "unknown action"}


@app.post("/api/silicosis/field/hear")
async def field_hear(request: Request):
    """Cough clips (2 s, 16 kHz) → Google HeAR embeddings + classifier, if configured."""
    from app import silico_field
    b = await request.json()
    return silico_field.hear_predict(b.get("clips") or [])


@app.get("/api/silicosis/image/{rid}")
def silicosis_image(rid: str):
    from fastapi import HTTPException
    from fastapi.responses import FileResponse
    from app import silicosis
    p = silicosis.image_path(rid)
    if not p:
        raise HTTPException(404, "not found")
    return FileResponse(p, media_type="image/jpeg")
