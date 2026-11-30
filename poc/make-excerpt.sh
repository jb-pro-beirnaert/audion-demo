#!/bin/bash
# Cuts a test-set excerpt that may span two consecutive 10-min recordings.
# Usage: poc/make-excerpt.sh <date> <station> <HH:MM:SS start> <HH:MM:SS end>
# Output: $RADIO_DIR/excerpts/<station>_<date>_<HH-MM-SS>.mp3 (outside the repo, never committed).
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
if [ -z "${RADIO_DIR:-}" ] && [ -f "$ROOT/.env" ]; then
  RADIO_DIR="$(grep -E '^RADIO_DIR=' "$ROOT/.env" | tail -1 | cut -d= -f2-)"
fi
: "${RADIO_DIR:?RADIO_DIR is not set (add it to .env)}"

DAY="$1" STATION="$2" START="$3" END="$4"
secs() { IFS=: read -r h m s <<<"$1"; echo $((10#$h * 3600 + 10#$m * 60 + 10#$s)); }
S=$(secs "$START") E=$(secs "$END")

LIST="$(mktemp)"
trap 'rm -f "$LIST"' EXIT
for f in "$RADIO_DIR/$DAY/$STATION/${STATION}"_*.mp3; do
  base="$(basename "$f" .mp3)"
  fs=$(secs "$(echo "${base#${STATION}_}" | tr - :)")
  dur=$(ffprobe -v error -show_entries format=duration -of csv=p=0 "$f" 2>/dev/null | cut -d. -f1) || continue
  [ -n "$dur" ] || continue
  fe=$((fs + dur))
  if [ "$fe" -gt "$S" ] && [ "$fs" -lt "$E" ]; then
    echo "file '$f'" >>"$LIST"
    [ "$S" -gt "$fs" ] && echo "inpoint $((S - fs))" >>"$LIST"
    [ "$E" -lt "$fe" ] && echo "outpoint $((E - fs))" >>"$LIST"
  fi
done

mkdir -p "$RADIO_DIR/excerpts"
OUT="$RADIO_DIR/excerpts/${STATION}_${DAY}_$(echo "$START" | tr : -).mp3"
ffmpeg -nostdin -hide_banner -loglevel error -y -f concat -safe 0 -i "$LIST" -c:a libmp3lame -b:a 128k "$OUT"
echo "$OUT ($(ffprobe -v error -show_entries format=duration -of csv=p=0 "$OUT")s)"
