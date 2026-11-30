"""Batch music / speech classification with inaSpeechSegmenter (V0).

Usage (inside the container):
    classify.py PATH [PATH ...] [--chunk-s 30] [--threshold-s 3]

Each PATH is an audio file or a directory (searched recursively for .mp3)
under RADIO_ROOT (/radio). For each file, writes a JSON to
OUT_ROOT (/out)/<same relative path>.json with:
  - segments: [{label, startMs, endMs}] (labels: speech, music, noise, noEnergy)
  - chunks: per fixed-size chunk, seconds of speech and whether it passes the threshold
  - summary: total, speech, music-only shares
Then prints a summary table over all processed files.
"""

import argparse
import json
import sys
from pathlib import Path

RADIO_ROOT = Path("/radio")
OUT_ROOT = Path("/out")


def collect(paths: list[str]) -> list[Path]:
    files: list[Path] = []
    for p in paths:
        path = Path(p)
        if not path.is_absolute():
            path = RADIO_ROOT / path
        if path.is_dir():
            files.extend(sorted(path.rglob("*.mp3")))
        elif path.is_file():
            files.append(path)
        else:
            sys.exit(f"Not found: {path}")
    return files


def overlap(a0: float, a1: float, b0: float, b1: float) -> float:
    return max(0.0, min(a1, b1) - max(a0, b0))


def analyse(segments: list[tuple[str, float, float]], chunk_s: float, threshold_s: float) -> dict:
    duration = max((end for _, _, end in segments), default=0.0)
    total_by_label: dict[str, float] = {}
    for label, start, end in segments:
        total_by_label[label] = total_by_label.get(label, 0.0) + (end - start)

    chunks = []
    t = 0.0
    while t < duration:
        end = min(t + chunk_s, duration)
        speech = sum(overlap(t, end, s, e) for label, s, e in segments if label == "speech")
        chunks.append({
            "startMs": round(t * 1000),
            "endMs": round(end * 1000),
            "speechS": round(speech, 2),
            "keep": speech >= threshold_s,
        })
        t = end

    kept = sum(1 for c in chunks if c["keep"])
    return {
        "segments": [
            {"label": label, "startMs": round(s * 1000), "endMs": round(e * 1000)}
            for label, s, e in segments
        ],
        "chunks": chunks,
        "summary": {
            "durationS": round(duration, 1),
            "secondsByLabel": {k: round(v, 1) for k, v in sorted(total_by_label.items())},
            "speechShare": round(total_by_label.get("speech", 0.0) / duration, 3) if duration else 0,
            "chunkS": chunk_s,
            "thresholdS": threshold_s,
            "chunks": len(chunks),
            "chunksKept": kept,
            "chunksSkippedShare": round(1 - kept / len(chunks), 3) if chunks else 0,
        },
    }


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("paths", nargs="+", help="files or directories, absolute or relative to /radio")
    parser.add_argument("--chunk-s", type=float, default=30.0, help="chunk size in seconds (default 30)")
    parser.add_argument("--threshold-s", type=float, default=3.0, help="speech seconds to keep a chunk (default 3)")
    args = parser.parse_args()

    files = collect(args.paths)
    if not files:
        sys.exit("No .mp3 file found")

    # Imported late: TensorFlow is slow to load, keep --help fast.
    from inaSpeechSegmenter import Segmenter

    seg = Segmenter(detect_gender=False)
    rows = []
    for f in files:
        print(f"… {f}", file=sys.stderr, flush=True)
        segments = [(label, float(s), float(e)) for label, s, e in seg(str(f))]
        result = {"audioFile": str(f.relative_to(RADIO_ROOT)) if f.is_relative_to(RADIO_ROOT) else str(f)}
        result.update(analyse(segments, args.chunk_s, args.threshold_s))

        rel = f.relative_to(RADIO_ROOT) if f.is_relative_to(RADIO_ROOT) else Path(f.name)
        out = (OUT_ROOT / rel).with_suffix(".json")
        out.parent.mkdir(parents=True, exist_ok=True)
        out.write_text(json.dumps(result, ensure_ascii=False, indent=2))
        rows.append((result["audioFile"], result["summary"]))

    print(f"\n{'file':<50} {'dur(s)':>7} {'speech':>7} {'music':>7} {'skipped':>8}")
    for name, s in rows:
        music = s["secondsByLabel"].get("music", 0.0)
        print(f"{name:<50} {s['durationS']:>7} {s['speechShare']:>7.1%} {music / s['durationS'] if s['durationS'] else 0:>7.1%} {s['chunksSkippedShare']:>8.1%}")


if __name__ == "__main__":
    main()
