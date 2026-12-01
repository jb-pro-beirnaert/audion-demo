"""Demo part of the application video, rendered from screenshots of the real UI (video/shots/).

Each shot is a screenshot filmed by a virtual camera (eased pans and zooms), with animated boxes,
a spotlight, a cursor that clicks and a scene label — the Panora engine, adapted. A shot can also be
a sequence of screenshots (`seq`) played over its duration (chat typing and answering).
Times are clip seconds, PLANNED from video/script.md until the voiceover is recorded.

Usage: video/.venv/bin/python video/render_demo.py [--posters t1 t2 ...]
"""

import subprocess
import sys
from pathlib import Path

from PIL import Image, ImageDraw

from render_diagram import FF, FPS, H, W, font, sm

OUT = Path(__file__).parent
SHOTS = OUT / "shots"
XF = 0.3                      # crossfade between shots

ACCENT = (234, 88, 12)
RED = (220, 38, 38)
GREEN = (22, 163, 74)
BLUE = (37, 99, 235)
INK = (30, 41, 59)
AI_COL = (124, 58, 237)

_img = {}


def load(name):
    if name not in _img:
        _img[name] = Image.open(SHOTS / name).convert("RGB")
    return _img[name]


from demo_shots import SHOTS_SPEC, DURATION  # noqa: E402  (the edit decision list)


# ------------------------------------------------------------------ camera

def cam_at(cam, u):
    if u <= cam[0][0]:
        return cam[0][1:]
    for (ta, *a), (tb, *b) in zip(cam, cam[1:]):
        if u <= tb:
            e = sm((u - ta) / (tb - ta)) if tb > ta else 1.0
            return tuple(x + (y - x) * e for x, y in zip(a, b))
    return cam[-1][1:]


def view(img, cx, cy, zoom):
    vw, vh = W / zoom, H / zoom
    vw, vh = min(vw, img.width), min(vh, img.height, img.width * H / W)
    vw = vh * W / H
    x0 = min(max(cx - vw / 2, 0), img.width - vw)
    y0 = min(max(cy - vh / 2, 0), img.height - vh)
    return x0, y0, W / vw


# ------------------------------------------------------------------ overlays

def rbox(d, box, r, outline, width, fill=None):
    d.rounded_rectangle(box, r, outline=outline, width=width, fill=fill)


def draw_cursor(d, x, y, press):
    s = 1.0 - 0.12 * press
    pts = [(0, 0), (0, 34), (9, 26), (15, 40), (21, 37), (15, 24), (27, 24)]
    poly = [(x + px * s * 1.15, y + py * s * 1.15) for px, py in pts]
    d.polygon([(px + 2, py + 3) for px, py in poly], fill=(0, 0, 0, 70))
    d.polygon(poly, fill=(255, 255, 255, 255), outline=(15, 23, 42, 255))
    d.line(poly + [poly[0]], fill=(15, 23, 42, 255), width=2)


def label_chip(d, text, a):
    if a <= 0.01:
        return
    f = font(28, bold=True)
    w = f.getlength(text) / 2
    x, y = 48, H - 92
    box = (x, y, x + w + 56, y + 58)
    d.rounded_rectangle(box, 29, fill=(15, 23, 42, int(225 * a)))
    d.ellipse((x + 20, y + 22, x + 34, y + 36), fill=ACCENT + (int(255 * a),))
    d.text((x + 44, y + 29), text, font=font(14, bold=True).font_variant(size=28), fill=(255, 255, 255, int(255 * a)),
           anchor="lm")


def render_shot(spec, t):
    ta, tb = spec["t"]
    u = t - ta
    if "seq" in spec:
        seq = spec["seq"]
        k = min(len(seq) - 1, int(sm(u / (tb - ta)) * 0.15 * len(seq) + (u / (tb - ta)) * 0.85 * len(seq)))
        img = load(seq[k])
    else:
        img = load(spec["src"])
    cx, cy, z = cam_at(spec["cam"], u)
    x0, y0, k = view(img, cx, cy, z)
    frame = img.crop((round(x0), round(y0), round(x0 + W / k), round(y0 + H / k))).resize((W, H), Image.BICUBIC)
    frame = frame.convert("RGBA")
    over = Image.new("RGBA", (W, H), (0, 0, 0, 0))
    d = ImageDraw.Draw(over)

    def scr(px, py):
        return (px - x0) * k, (py - y0) * k

    boxes = [n for n in spec["notes"] if n[0] == "box" and t >= n[1]]
    # an older box fades out 2.5 s after it appeared, so a long shot never piles them up
    boxes = [n for i, n in enumerate(boxes) if i == len(boxes) - 1 or t < n[1] + 2.9]
    # spotlight: dim everything but the newest spotlit box
    spots = [n for n in boxes if n[4]]
    if spots:
        n = spots[-1]
        a = sm((t - n[1]) / 0.3)
        (bx0, by0), (bx1, by1) = scr(*n[2][:2]), scr(*n[2][2:])
        dim = Image.new("RGBA", (W, H), (15, 23, 42, int(95 * a)))
        hole = Image.new("L", (W, H), 255)
        ImageDraw.Draw(hole).rounded_rectangle((bx0 - 10, by0 - 10, bx1 + 10, by1 + 10), 16, fill=0)
        dim.putalpha(Image.eval(hole, lambda v: int(v * 95 * a / 255)))
        over = Image.alpha_composite(over, dim)
        d = ImageDraw.Draw(over)
    for n in boxes:
        _, t0, rect, col, _spot = n
        a = sm((t - t0) / 0.28)
        if n is not boxes[-1]:
            a *= 1 - sm((t - t0 - 2.5) / 0.4)
        grow = 1 + 0.18 * (1 - a)
        (bx0, by0), (bx1, by1) = scr(*rect[:2]), scr(*rect[2:])
        mx, my = (bx0 + bx1) / 2, (by0 + by1) / 2
        hw, hh = (bx1 - bx0) / 2 * grow + 10, (by1 - by0) / 2 * grow + 10
        box = (mx - hw, my - hh, mx + hw, my + hh)
        d.rounded_rectangle(box, 14, outline=col + (int(255 * a),), width=6, fill=col + (int(22 * a),))
    for n in spec["notes"]:
        if n[0] == "cursor":
            _, ts, p0, p1, tc = n
            if t < ts:
                continue
            e = sm((t - ts) / max(0.01, tc - ts - 0.08))
            x, y = scr(p0[0] + (p1[0] - p0[0]) * e, p0[1] + (p1[1] - p0[1]) * e)
            press = 1.0 if tc <= t < tc + 0.15 else 0.0
            if t >= tc:
                r = sm((t - tc) / 0.45)
                if r < 1:
                    rad = 14 + 46 * r
                    d.ellipse((x - rad, y - rad, x + rad, y + rad), outline=ACCENT + (int(230 * (1 - r)),), width=5)
            draw_cursor(d, x, y, press)
    la = sm((t - ta) / 0.3) if spec.get("label") else 0
    label_chip(d, spec.get("label", ""), la)
    return Image.alpha_composite(frame, over).convert("RGB")




def render(t):
    for i, spec in enumerate(SHOTS_SPEC):
        ta, tb = spec["t"]
        if ta <= t < tb or (i == len(SHOTS_SPEC) - 1 and t >= ta):
            img = render_shot(spec, t)
            if i > 0 and t < ta + XF:
                prev = render_shot(SHOTS_SPEC[i - 1], t)
                img = Image.blend(prev, img, sm((t - ta) / XF))
            return img
    return render_shot(SHOTS_SPEC[0], t)


def main():
    if "--posters" in sys.argv:
        times = [float(x) for x in sys.argv[sys.argv.index("--posters") + 1:]]
        (OUT / "out").mkdir(exist_ok=True)
        for t in times or [spec["t"][0] + 0.8 * (spec["t"][1] - spec["t"][0]) for spec in SHOTS_SPEC]:
            render(t).save(OUT / "out" / f"D_poster_{t:.1f}s.png")
        return
    n = round(DURATION * FPS)
    name = OUT / "out" / "D_demo.mp4"
    proc = subprocess.Popen(
        [FF, "-y", "-loglevel", "error", "-f", "rawvideo", "-pix_fmt", "rgb24", "-s", f"{W}x{H}", "-r", str(FPS),
         "-i", "-", "-c:v", "libx264", "-pix_fmt", "yuv420p", "-crf", "17", "-preset", "medium",
         "-movflags", "+faststart", str(name)],
        stdin=subprocess.PIPE,
    )
    for i in range(n):
        proc.stdin.write(render(i / FPS).tobytes())
    proc.stdin.close()
    proc.wait()
    print(f"{name} · {n / FPS:.2f} s")


if __name__ == "__main__":
    main()
