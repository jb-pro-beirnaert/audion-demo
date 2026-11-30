# Audio classifier — music / speech segmentation with inaSpeechSegmenter.
# Runs in Docker to get a TensorFlow-compatible Python (the host has 3.15).
# V0: batch command only (see classify.py). V2 adds the POST /classify API.
FROM python:3.12-slim

RUN apt-get update \
    && apt-get install -y --no-install-recommends ffmpeg \
    && rm -rf /var/lib/apt/lists/*

WORKDIR /app

COPY requirements.txt .
# inaSpeechSegmenter 0.8 declares tensorflow[and-cuda] + onnxruntime-gpu.
# We run on CPU, so install it without its declared deps and pin CPU ones.
RUN pip install --no-cache-dir -r requirements.txt \
    && pip install --no-cache-dir --no-deps inaSpeechSegmenter==0.8.0

# Download the model weights at build time so runs work offline.
RUN python -c "from inaSpeechSegmenter import Segmenter; Segmenter(detect_gender=False)"

COPY classify.py .

ENTRYPOINT ["python", "/app/classify.py"]
