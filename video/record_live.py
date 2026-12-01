"""Records the UI of the running live session as video in segments (screenshots at ~4 fps piped
into ffmpeg, H.264 MP4; Playwright's own video recorder needs a download), into
video/shots/live_video/, with a log of what was on screen and when (wall clock), so the segments
that caught an ad can be kept and the rest deleted.

Each segment: Écoute (rotating station) most of the time, then a short look at the control room.
Stops after max_minutes, or when free disk space drops below 3 GB.

Usage: video/.venv/bin/python video/record_live.py [max_minutes] [segment_s]
"""

import shutil
import subprocess
import sys
import time
from datetime import datetime
from pathlib import Path

import imageio_ffmpeg
from playwright.sync_api import sync_playwright

FF = imageio_ffmpeg.get_ffmpeg_exe()

DIR = Path(__file__).parent / "shots" / "live_video"
STATIONS = ["RTL", "NRJ", "SKYROCK"]
MIN_FREE = 3 * 1024 ** 3


def log(msg):
    line = f"{datetime.now().strftime('%H:%M:%S')} {msg}"
    print(line, flush=True)
    with open(DIR / "log.txt", "a") as f:
        f.write(line + "\n")


def main():
    max_min = float(sys.argv[1]) if len(sys.argv) > 1 else 30
    seg_s = float(sys.argv[2]) if len(sys.argv) > 2 else 240
    DIR.mkdir(parents=True, exist_ok=True)
    t0 = time.time()
    k = 0
    with sync_playwright() as p:
        b = p.chromium.launch(channel="chrome")
        while time.time() - t0 < max_min * 60:
            if shutil.disk_usage(DIR).free < MIN_FREE:
                log("stop: less than 3 GB free")
                break
            ctx = b.new_context(viewport={"width": 1920, "height": 1080}, color_scheme="light")
            pg = ctx.new_page()
            enc = subprocess.Popen(
                [FF, "-y", "-loglevel", "error", "-f", "image2pipe", "-use_wallclock_as_timestamps", "1",
                 "-i", "-", "-c:v", "libx264", "-preset", "veryfast", "-crf", "20", "-pix_fmt", "yuv420p",
                 "-r", "12", "-fps_mode", "cfr", str(DIR / f"seg{k:02d}.mp4")], stdin=subprocess.PIPE)

            def film(ms):
                end = time.time() + ms / 1000
                while time.time() < end:
                    enc.stdin.write(pg.screenshot(type="jpeg", quality=85))
                    pg.wait_for_timeout(150)
            pg.set_default_timeout(10000)
            log(f"seg{k:02d} start")
            try:
                pg.goto("http://localhost:5173")
                pg.wait_for_timeout(2500)
                st = STATIONS[k % 3]
                pg.get_by_text("Écoute", exact=True).first.click()
                pg.get_by_text(st, exact=True).first.click()
                log(f"seg{k:02d} ecoute {st}")
                film(int((seg_s - 55) * 1000))
                for tab, key, secs in (("Salle de contrôle", "salle", 25), ("Ripostes", "ripostes", 15),
                                       ("Tableau de bord", "tableau", 15)):
                    pg.get_by_text(tab, exact=True).first.click()
                    log(f"seg{k:02d} {key}")
                    film(secs * 1000)
            except Exception as e:  # keep recording the next segment
                log(f"seg{k:02d} error {str(e)[:120]}")
            enc.stdin.close()
            enc.wait()
            ctx.close()
            log(f"seg{k:02d} end")
            k += 1
        b.close()


if __name__ == "__main__":
    main()
