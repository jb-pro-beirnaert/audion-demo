"""Screenshots of the demo UI for the demo clip (video/shots/, 1920×1080, French UI, light theme).

Usage: video/.venv/bin/python video/capture.py <name> [tab] [--station NRJ] [--full] [--wait ms]
Drives the local front end (http://localhost:5173) with Playwright through the installed Chrome.
"""

import sys
from pathlib import Path

from playwright.sync_api import sync_playwright

SHOTS = Path(__file__).parent / "shots"
URL = "http://localhost:5173/#/sessions/bc6c5d2c-6086-411a-8ab8-22d151348898"


def arg(flag, default=None):
    return sys.argv[sys.argv.index(flag) + 1] if flag in sys.argv else default


def main():
    name = sys.argv[1]
    pos = [a for a in sys.argv[2:] if not a.startswith("--")]
    flags_with_values = {arg("--station"), arg("--wait")}
    pos = [a for a in pos if a not in flags_with_values]
    tab = pos[0] if pos else None
    SHOTS.mkdir(exist_ok=True)
    with sync_playwright() as p:
        b = p.chromium.launch(channel="chrome")
        pg = b.new_page(viewport={"width": 1920, "height": 1080}, color_scheme="light")
        pg.goto(URL)
        pg.wait_for_timeout(2000)
        if arg("--station"):
            pg.get_by_text(arg("--station"), exact=True).first.click()
            pg.wait_for_timeout(800)
        if tab:
            pg.get_by_text(tab, exact=True).first.click()
        pg.wait_for_timeout(int(arg("--wait", "2500")))
        pg.screenshot(path=str(SHOTS / f"{name}.png"), full_page="--full" in sys.argv)
        b.close()
    print(SHOTS / f"{name}.png")


if __name__ == "__main__":
    main()
