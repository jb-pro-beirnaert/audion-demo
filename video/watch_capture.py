"""Keeps one page open on the running session (so live notifications accumulate) and takes a
screenshot of each tab every PERIOD seconds into video/shots/live/, until the session is done.

Usage: video/.venv/bin/python video/watch_capture.py [period_s] [max_minutes]
"""

import sys
import time
from pathlib import Path

from playwright.sync_api import sync_playwright

LIVE = Path(__file__).parent / "shots" / "live"
TABS = ["Écoute", "Notifications", "Ripostes", "Salle de contrôle", "Tableau de bord"]
STATIONS = ["NRJ", "RTL", "SKYROCK"]


def main():
    period = float(sys.argv[1]) if len(sys.argv) > 1 else 30
    max_min = float(sys.argv[2]) if len(sys.argv) > 2 else 25
    LIVE.mkdir(parents=True, exist_ok=True)
    t_start = time.time()
    with sync_playwright() as p:
        b = p.chromium.launch(channel="chrome")
        pg = b.new_page(viewport={"width": 1920, "height": 1080}, color_scheme="light")
        pg.set_default_timeout(10000)
        pg.goto("http://localhost:5173")
        pg.wait_for_timeout(3000)
        i = 0
        done_seen = 0
        while time.time() - t_start < max_min * 60:
            stamp = f"{int(time.time() - t_start):04d}"
            for tab in TABS:
              try:
                pg.get_by_text(tab, exact=True).first.click()
                pg.wait_for_timeout(1200)
                if tab == "Écoute":
                    st = STATIONS[i % 3]
                    pg.get_by_text(st, exact=True).first.click()
                    pg.wait_for_timeout(1200)
                    pg.screenshot(path=str(LIVE / f"{stamp}_ecoute_{st}.png"))
                else:
                    key = tab.split()[0].lower()
                    pg.screenshot(path=str(LIVE / f"{stamp}_{key}.png"))
              except Exception as e:  # never block the loop on one tab
                print(stamp, tab, "error", str(e)[:120], flush=True)
            body = pg.inner_text("body")
            print(stamp, "done" if "Terminée" in body or "terminée" in body else "running", flush=True)
            if "En cours" not in body.split("Écoute")[0]:
                done_seen += 1
            if done_seen >= 6:   # a few rounds after the end, for late ripostes
                break
            i += 1
            pg.wait_for_timeout(int(period * 1000))
        b.close()


if __name__ == "__main__":
    main()
