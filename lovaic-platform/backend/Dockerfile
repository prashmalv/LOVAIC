FROM python:3.10-slim

WORKDIR /app

# OpenCV + video (ffmpeg) runtime deps for detection & stream ingestion
RUN apt-get update && apt-get install -y --no-install-recommends \
        libgl1 libglib2.0-0 ffmpeg curl unzip ca-certificates \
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

COPY . .

# Model weights (yolov8n.pt, yolov8n-oiv7.pt) download lazily on first request.
EXPOSE 8000

CMD ["uvicorn", "main:app", "--host", "0.0.0.0", "--port", "8000"]
