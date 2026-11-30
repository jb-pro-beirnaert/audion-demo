"""Music / speech classifier HTTP API (V2).

POST /classify   body: one audio chunk (raw bytes, any format ffmpeg reads)
  → 200 {"speechS": float, "musicS": float, "durationS": float, "segments": [{label, startMs, endMs}]}
GET  /health     → 200 {"ok": true}

Ingest decides speech or music from speechS and its threshold (V0: 3 s per 30 s chunk).

Throughput: inaSpeechSegmenter needs ~1 s of CPU per 30 s chunk, i.e. ~x30 real time per
process. The segmenter runs in CLASSIFIER_WORKERS processes, and results are cached on disk
by SHA-256 of the chunk (CACHE_DIR), so replaying a recording at x100 costs nothing.
"""

import hashlib
import json
import os
import sys
import tempfile
import time
from concurrent.futures import ProcessPoolExecutor
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

MAX_BYTES = 20 * 1024 * 1024
PORT = int(os.environ.get("PORT", "8000"))
WORKERS = int(os.environ.get("CLASSIFIER_WORKERS", "3"))
CACHE_DIR = Path(os.environ.get("CACHE_DIR", "/cache"))

_segmenter = None


def _init_worker() -> None:
    global _segmenter
    from inaSpeechSegmenter import Segmenter  # slow import: once per worker process

    _segmenter = Segmenter(detect_gender=False)


def _segment(data: bytes) -> list[tuple[str, float, float]]:
    with tempfile.NamedTemporaryFile(suffix=".audio") as f:
        f.write(data)
        f.flush()
        return [(label, float(s), float(e)) for label, s, e in _segmenter(f.name)]


POOL: ProcessPoolExecutor | None = None


def classify(data: bytes) -> dict:
    digest = hashlib.sha256(data).hexdigest()
    cached = CACHE_DIR / digest[:2] / f"{digest}.json"
    if cached.exists():
        return {**json.loads(cached.read_text()), "cached": True}
    segments = POOL.submit(_segment, data).result()
    totals: dict[str, float] = {}
    for label, s, e in segments:
        totals[label] = totals.get(label, 0.0) + (e - s)
    result = {
        "speechS": round(totals.get("speech", 0.0), 2),
        "musicS": round(totals.get("music", 0.0), 2),
        "durationS": round(max((e for _, _, e in segments), default=0.0), 2),
        "segments": [
            {"label": label, "startMs": round(s * 1000), "endMs": round(e * 1000)}
            for label, s, e in segments
        ],
    }
    try:
        cached.parent.mkdir(parents=True, exist_ok=True)
        tmp = cached.with_suffix(".tmp")
        tmp.write_text(json.dumps(result))
        tmp.replace(cached)
    except OSError as err:  # a cache failure must not fail the request
        print(f"cache write failed: {err}", file=sys.stderr, flush=True)
    return {**result, "cached": False}


class Handler(BaseHTTPRequestHandler):
    def _send(self, status: int, body: dict) -> None:
        raw = json.dumps(body).encode()
        self.send_response(status)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(raw)))
        self.end_headers()
        self.wfile.write(raw)

    def do_GET(self) -> None:  # noqa: N802
        if self.path == "/health":
            self._send(200, {"ok": True})
        else:
            self._send(404, {"error": "not found"})

    def do_POST(self) -> None:  # noqa: N802
        if self.path != "/classify":
            return self._send(404, {"error": "not found"})
        length = int(self.headers.get("Content-Length") or 0)
        if length <= 0 or length > MAX_BYTES:
            return self._send(400, {"error": f"body must be 1 to {MAX_BYTES} bytes of audio"})
        data = self.rfile.read(length)
        started = time.monotonic()
        try:
            result = classify(data)
        except Exception as err:  # unreadable audio, ffmpeg error…
            return self._send(422, {"error": str(err)[:300]})
        result["elapsedMs"] = round((time.monotonic() - started) * 1000)
        self._send(200, result)

    def log_message(self, fmt: str, *args) -> None:  # quieter than the default access log
        if os.environ.get("ACCESS_LOG"):
            super().log_message(fmt, *args)


if __name__ == "__main__":
    print(f"Loading inaSpeechSegmenter in {WORKERS} worker process(es)…", file=sys.stderr, flush=True)
    POOL = ProcessPoolExecutor(max_workers=WORKERS, initializer=_init_worker)
    # Warm every worker up before accepting traffic (model load takes several seconds).
    list(POOL.map(time.sleep, [0.5] * WORKERS))
    print(f"Classifier listening on :{PORT}", file=sys.stderr, flush=True)
    ThreadingHTTPServer(("0.0.0.0", PORT), Handler).serve_forever()
