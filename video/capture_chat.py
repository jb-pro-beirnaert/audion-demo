"""Asks the chat a question on the current session and screenshots the panel while it answers
(tool calls to the MCP server, then the answer) into video/shots/chat/.

Usage: video/.venv/bin/python video/capture_chat.py "<question>" [session_id]
"""

import sys
import time
from pathlib import Path

from playwright.sync_api import sync_playwright

OUT = Path(__file__).parent / "shots" / "chat"


def main():
    question = sys.argv[1]
    session = sys.argv[2] if len(sys.argv) > 2 else None
    OUT.mkdir(parents=True, exist_ok=True)
    with sync_playwright() as p:
        b = p.chromium.launch(channel="chrome")
        pg = b.new_page(viewport={"width": 1920, "height": 1080}, color_scheme="light")
        pg.set_default_timeout(15000)
        pg.goto("http://localhost:5173" + (f"/#/sessions/{session}" if session else ""))
        pg.wait_for_timeout(2500)
        pg.get_by_text("Poser une question").first.click()
        pg.wait_for_timeout(1000)
        pg.screenshot(path=str(OUT / "00_open.png"))
        box = pg.get_by_placeholder("Votre question…")
        box.click()
        box.type(question, delay=35)
        pg.screenshot(path=str(OUT / "01_typed.png"))
        box.press("Enter")
        t0 = time.time()
        k = 2
        while time.time() - t0 < 120:
            pg.wait_for_timeout(2000)
            pg.screenshot(path=str(OUT / f"{k:02d}_t{int(time.time() - t0):03d}.png"))
            k += 1
            if pg.get_by_placeholder("Votre question…").is_enabled() and time.time() - t0 > 6:
                break
        pg.wait_for_timeout(1500)
        pg.screenshot(path=str(OUT / f"{k:02d}_final.png"))
        print(pg.locator(".chat-log").inner_text()[-2500:])
        b.close()


if __name__ == "__main__":
    main()
