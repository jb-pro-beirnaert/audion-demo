#!/bin/bash
# Records the 4 stations in parallel, split into 10-minute MP3 files.
# Output: $RADIO_DIR/<date>/<station>/<station>_HH-MM-SS.mp3
# Usage: scripts/record-radios.sh [duration]   (e.g. 03:00:00, default 3 h)
# RADIO_DIR comes from the environment or from the repository's .env.

set -u

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
if [ -z "${RADIO_DIR:-}" ] && [ -f "$ROOT/.env" ]; then
  RADIO_DIR="$(grep -E '^RADIO_DIR=' "$ROOT/.env" | tail -1 | cut -d= -f2-)"
fi
: "${RADIO_DIR:?RADIO_DIR is not set (add it to .env)}"

DURATION="${1:-03:00:00}"
DAY="$(date +%F)"
OUT="$RADIO_DIR/$DAY"
FFMPEG="$(command -v ffmpeg || echo /opt/homebrew/bin/ffmpeg)"

mkdir -p "$OUT"

record() {
  local name="$1" url="$2"
  mkdir -p "$OUT/$name"
  "$FFMPEG" -nostdin -hide_banner -loglevel error \
    -reconnect 1 -reconnect_streamed 1 -reconnect_delay_max 30 \
    -i "$url" -map 0:a:0 -t "$DURATION" -vn \
    -c:a libmp3lame -b:a 128k \
    -f segment -segment_time 600 -reset_timestamps 1 -strftime 1 \
    "$OUT/$name/${name}_%H-%M-%S.mp3" \
    2> "$OUT/$name/ffmpeg.log" &
  echo "▶ $name -> $OUT/$name"
}

record rtl     "http://icecast.rtl.fr/rtl-1-44-128"
# RMC: use the master playlist. The fixed no_ssai/128k/media.m3u8 URL is a
# frozen playlist (stops after ~11 s); the master hands out a live session URL.
record rmc     "https://hls-rmc.nextradiotv.com/no_ssai/master.m3u8"
record nrj     "https://streaming.nrjaudio.fm/ou5k6tirv93h"
record skyrock "https://icecast.skyrock.net/s/natio_mp3_128k"

wait
echo "✔ Done: $OUT"
