# --- Stage 1: build the LOVAIC Engine ONNX weights ---------------------------
# D-FINE (LOVAIC Detect) needs transformers>=4.57 to export, while the API keeps
# its own pinned stack — so export happens in a throwaway stage and only the
# verified .onnx files (~28 MB) reach the final image.
FROM python:3.11-slim AS engine-export
RUN apt-get update && apt-get install -y --no-install-recommends libgl1 libglib2.0-0 \
    && rm -rf /var/lib/apt/lists/*
RUN pip install --no-cache-dir --index-url https://download.pytorch.org/whl/cpu \
        torch==2.14.1 torchvision==0.29.2 \
    && pip install --no-cache-dir "transformers==4.57.6" onnx onnxruntime==1.23.2 \
        opencv-python-headless numpy
COPY tools/export_engine.py /export/export_engine.py
RUN python /export/export_engine.py /export/engine

# --- Stage 2: API server -----------------------------------------------------
FROM python:3.10-slim

WORKDIR /app

# OpenCV + video (ffmpeg) runtime deps for detection & stream ingestion
RUN apt-get update && apt-get install -y --no-install-recommends \
        libgl1 libglib2.0-0 ffmpeg curl unzip ca-certificates git \
    && rm -rf /var/lib/apt/lists/*

# Deno = JS runtime yt-dlp uses to solve YouTube's player/nsig challenge
# (without it, authenticated YouTube extraction fails with "page needs reloaded").
RUN curl -fsSL https://deno.land/install.sh | DENO_INSTALL=/usr/local sh \
    && deno --version

COPY requirements.txt .
RUN pip install --no-cache-dir -r requirements.txt

# Gender model (best-effort male/female estimate) — not stored in git.
RUN mkdir -p models \
    && curl -fsSL -o models/gender_deploy.prototxt \
        https://raw.githubusercontent.com/spmallick/learnopencv/master/AgeGender/gender_deploy.prototxt \
    && curl -fsSL -o models/gender_net.caffemodel \
        https://github.com/smahesh29/Gender-and-Age-Detection/raw/master/gender_net.caffemodel \
    || echo "gender model download skipped (feature will no-op)"

# Fasal Rakshak crop-diagnosis vision model (~600 MB) baked into the image so a
# fresh revision is ready instantly and does not depend on Hugging Face at boot.
RUN python -c "from transformers import CLIPModel, CLIPProcessor; \
m='openai/clip-vit-base-patch16'; CLIPProcessor.from_pretrained(m); CLIPModel.from_pretrained(m)" \
    || echo "CLIP pre-download skipped (will download on first use)"

# Silicosis screening chest X-ray models (BiomedCLIP ~800 MB + torchxrayvision
# DenseNet ~30 MB) baked in for the same reason.
RUN python -c "import open_clip, torchxrayvision as xrv; \
open_clip.create_model_from_pretrained('hf-hub:microsoft/BiomedCLIP-PubMedBERT_256-vit_base_patch16_224'); \
xrv.models.DenseNet(weights='densenet121-res224-all')" \
    || echo "silicosis model pre-download skipped (will download on first use)"

# LOVAIC Ground (open-vocabulary detector, OmDet-Turbo ~0.5 GB), baked in.
RUN python -c "from transformers import AutoProcessor, OmDetTurboForObjectDetection; \
m='omlab/omdet-turbo-swin-tiny-hf'; AutoProcessor.from_pretrained(m); OmDetTurboForObjectDetection.from_pretrained(m)" \
    || echo "LOVAIC Ground pre-download skipped (will download on first use)"

# Lost & Found visual matching (DINOv2-small ~85 MB), baked in.
RUN python -c "from transformers import AutoImageProcessor, AutoModel; \
m='facebook/dinov2-small'; AutoImageProcessor.from_pretrained(m); AutoModel.from_pretrained(m)" \
    || echo "DINOv2 pre-download skipped (will download on first use)"

# Compatibility engine weights (YOLO26s + seg, YOLOE-26 open-vocab, YOLOv8n Open Images) baked in so the
# switch is instant during a demo.
RUN python -c "from ultralytics import YOLO, YOLOE; [YOLO(w) for w in ('yolo26s.pt', 'yolo26s-seg.pt', 'yolov8n-oiv7.pt')]; YOLOE('yoloe-26s-seg.pt').set_classes(['person', 'helmet'])" \
    || echo "compatibility weights pre-download skipped (will download on first use)"

COPY . .

# LOVAIC Detect + Segment (verified ONNX from stage 1).
COPY --from=engine-export /export/engine models/engine

EXPOSE 8000

CMD ["uvicorn", "main:app", "--host", "0.0.0.0", "--port", "8000"]
