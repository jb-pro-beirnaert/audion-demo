"""Music filter eval (V2): no test-set ad may be lost by skipping music chunks.

Replays every excerpt of evals/dataset/ the way Ingest does: 30 s chunks every 28 s, each
chunk cut with ffmpeg and classified on its own, "speech" if it holds at least the threshold
of speech. An ad is lost when more than half of it lies in chunks classified as music
(those chunks are never transcribed). Exit code 1 when an ad is lost.

Usage: docker compose run --rm --entrypoint python audio-classifier /app/eval_music_filter.py
       [--threshold-s 3]   (dataset mounted at /dataset, recordings at /radio)
"""

import argparse
import json
import subprocess
import sys
import tempfile
from pathlib import Path

CHUNK_MS, OVERLAP_MS = 30_000, 2_000
STRIDE_MS = CHUNK_MS - OVERLAP_MS


def plan(duration_ms: int) -> list[tuple[int, int]]:
    out, start = [], 0
    while start < duration_ms:
        out.append((start, min(CHUNK_MS, duration_ms - start)))
        if start + CHUNK_MS >= duration_ms:
            break
        start += STRIDE_MS
    return out


def owned(i: int, start: int, n: int) -> tuple[int, int]:
    """Same split as core-api: the 2 s overlap is cut in its middle."""
    lo = 0 if i == 0 else start + OVERLAP_MS // 2
    hi = 10**12 if i == n - 1 else start + STRIDE_MS + OVERLAP_MS // 2
    return lo, hi


def main() -> None:
    p = argparse.ArgumentParser()
    p.add_argument("--dataset", default="/dataset")
    p.add_argument("--radio", default="/radio")
    p.add_argument("--threshold-s", type=float, default=3.0)
    args = p.parse_args()

    from inaSpeechSegmenter import Segmenter

    seg = Segmenter(detect_gender=False)
    total_chunks = skipped_chunks = total_ads = lost_ads = 0
    for f in sorted(Path(args.dataset).glob("*.json")):
        truth = json.loads(f.read_text())
        audio = Path(args.radio) / truth["audioFile"]
        if not audio.exists():
            print(f"- {truth['audioFile']}: audio not found, skipped")
            continue
        chunks = plan(truth["durationMs"])
        music_ranges = []
        with tempfile.TemporaryDirectory() as tmp:
            for i, (start, dur) in enumerate(chunks):
                out = Path(tmp) / f"{i}.mp3"
                subprocess.run(
                    ["ffmpeg", "-v", "error", "-y", "-ss", f"{start / 1000:.3f}", "-t", f"{dur / 1000:.3f}",
                     "-i", str(audio), "-vn", "-c:a", "libmp3lame", "-b:a", "128k", str(out)],
                    check=True,
                )
                speech = sum(e - s for label, s, e in seg(str(out)) if label == "speech")
                if speech < args.threshold_s:
                    music_ranges.append(owned(i, start, len(chunks)))
        total_chunks += len(chunks)
        skipped_chunks += len(music_ranges)
        lost = []
        for ad in truth["ads"]:
            hidden = sum(max(0, min(ad["endMs"], hi) - max(ad["startMs"], lo)) for lo, hi in music_ranges)
            if hidden > (ad["endMs"] - ad["startMs"]) / 2:
                lost.append(ad)
        total_ads += len(truth["ads"])
        lost_ads += len(lost)
        print(f"- {truth['audioFile']}: {len(music_ranges)}/{len(chunks)} chunks skipped as music, "
              f"{len(lost)}/{len(truth['ads'])} ads lost")
        for ad in lost:
            print(f"    lost {ad['brand']} {ad['startMs'] / 1000:.0f}–{ad['endMs'] / 1000:.0f} s")

    share = skipped_chunks / total_chunks if total_chunks else 0
    print(f"\nThreshold {args.threshold_s} s: {skipped_chunks}/{total_chunks} chunks skipped ({share:.0%}), "
          f"{lost_ads}/{total_ads} ads lost")
    sys.exit(1 if lost_ads else 0)


if __name__ == "__main__":
    main()
