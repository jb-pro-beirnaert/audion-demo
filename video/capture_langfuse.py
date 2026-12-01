"""Opens a Langfuse trace in a visible Chrome window with a dedicated profile (video/.pw-profile,
git-ignored), waits for Jean-Bryce to sign in, then screenshots the trace into video/shots/langfuse/.

Usage: video/.venv/bin/python video/capture_langfuse.py <trace_url>
"""

import sys
import time
from pathlib import Path

from playwright.sync_api import sync_playwright

HERE = Path(__file__).parent
OUT = HERE / "shots" / "langfuse"


def main():
    url = sys.argv[1]
    OUT.mkdir(parents=True, exist_ok=True)
    with sync_playwright() as p:
        ctx = p.chromium.launch_persistent_context(
            str(HERE / ".pw-profile"), channel="chrome", headless=False,
            viewport={"width": 1920, "height": 1080}, color_scheme="light")
        pg = ctx.pages[0] if ctx.pages else ctx.new_page()
        pg.goto(url)
        t0 = time.time()
        while time.time() - t0 < 900:           # 15 min to sign in
            try:
                body = pg.inner_text("body")
            except Exception:
                body = ""
            if ("/traces/" in pg.url and "do not have access" not in body and "Sign In" not in body
                    and "Sign in" not in body and len(body) > 400):
                break
            pg.wait_for_timeout(2000)
        print("on trace page:", pg.url, flush=True)
        pg.wait_for_timeout(8000)               # let the trace tree render
        pg.screenshot(path=str(OUT / "trace.png"))
        pg.screenshot(path=str(OUT / "trace_full.png"), full_page=True)
        print("saved", flush=True)
        ctx.close()


if __name__ == "__main__":
    main()
