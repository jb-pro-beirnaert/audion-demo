"""Part P of the application video (« Ce n'est pas un produit, c'est une démo… »): the title
« Pas un produit. Une démo. » (render_titles.draw_p), then real footage of a LIVE session, sped up:
the transcript rolling in, ads detected and analysed, the agents at work, the riposte proposed by
the watch agent. Footage: video/shots/live_video/segNN.mp4 (record_live.py, live session of
01/12/2026 on NRJ · RTL · Skyrock, autopilot on).

Clip time = raw voice - 10.5. Voice: "Pour avoir de vraies données" 3.82 ; "radio" 5.74 ;
"Des agents IA y repèrent les pubs" 6.4 ; "les analysent" 8.14 ; "et préparent des spots" 8.9 ;
"pour le client" 10.1 ; "basés sur les données de ses concurrents" 10.86 -> 12.2.

Usage: video/.venv/bin/python video/render_live.py [--posters t1 t2 ...]
"""

import subprocess
import sys
from pathlib import Path

import math
from PIL import Image, ImageDraw

import render_titles as rt
import timeline as tl
from render_demo import ACCENT, GREEN, AI_COL, cam_at, label_chip, sm, view
from render_diagram import FF, FPS, H, W, font

HERE = Path(__file__).parent
LIVE = HERE / "shots" / "live_video"
OUT = HERE / "out"
DURATION = tl.P[1] - tl.P[0]
TITLE_END = 3.6
XF = 0.25
RED = (220, 38, 38)

# (t0, t1, source, src0, src1 or None for a still, label, cam [(t rel, cx, cy, zoom)], boxes [(t abs, rect, colour)])
SHOTS = [
    (TITLE_END, 6.35, "seg00.mp4", 95, 185, "En direct · RTL · la transcription arrive",
     [(0.0, 960, 540, 1.0), (2.6, 840, 600, 1.18)], []),
    (6.35, 8.85, "seg03.mp4", 30, 140, "Pubs repérées et analysées en direct",
     [(0.0, 1400, 620, 1.25), (2.4, 1600, 660, 1.5)], []),
    (8.85, 10.9, "seg03.mp4", 247, 269, "Salle de contrôle · les agents au travail",
     [(0.0, 980, 680, 1.2), (2.0, 1120, 640, 1.35)], [(9.4, (1118, 545, 1308, 646), ACCENT)]),
    (10.9, DURATION, "live_riposte_leclerc.png", None, None, "Riposte proposée par l'agent de veille",
     [(0.0, 1270, 360, 1.4), (1.0, 1270, 360, 1.4), (1.6, 700, 560, 1.4)],
     [(11.05, (1009, 150, 1533, 300), ACCENT), (11.55, (1009, 350, 1533, 495), ACCENT),
      (12.35, (403, 692, 973, 722), RED)]),
]


class Reader:
    """Streams the frames of a source range, sped up to fill the shot, at the output frame rate."""

    def __init__(self, src, a, b, dur):
        speed = (b - a) / dur
        self.proc = subprocess.Popen(
            [FF, "-loglevel", "error", "-ss", str(a), "-t", str(b - a), "-i", str(LIVE / src),
             "-vf", f"setpts=PTS/{speed},fps={FPS},scale={W}:{H}", "-f", "rawvideo", "-pix_fmt", "rgb24", "-"],
            stdout=subprocess.PIPE)
        self.last = None

    def next(self):
        raw = self.proc.stdout.read(W * H * 3)
        if len(raw) == W * H * 3:
            self.last = Image.frombytes("RGB", (W, H), raw)
        return self.last


def badge(d, t):
    a = sm((t - TITLE_END) / 0.3)
    pulse = 0.55 + 0.45 * abs(math.sin(t * 3.2))
    x, y = 48, 40
    d.rounded_rectangle((x, y, x + 236, y + 56), 28, fill=(220, 38, 38, int(235 * a)))
    d.ellipse((x + 20, y + 20, x + 36, y + 36), fill=(255, 255, 255, int(255 * a * pulse)))
    d.text((x + 50, y + 28), "EN DIRECT", font=font(14, bold=True).font_variant(size=28),
           fill=(255, 255, 255, int(255 * a)), anchor="lm")


def shot_frame(shot, t, src_img):
    t0, t1, src, a, b, label, cam, boxes = shot
    cx, cy, z = cam_at(cam, t - t0)
    x0, y0, k = view(src_img, cx, cy, z)
    frame = src_img.crop((round(x0), round(y0), round(x0 + W / k), round(y0 + H / k))).resize((W, H), Image.BICUBIC)
    over = Image.new("RGBA", (W, H), (0, 0, 0, 0))
    d = ImageDraw.Draw(over)
    live = [bx for bx in boxes if t >= bx[0]]
    for tb, rect, col in live:
        al = sm((t - tb) / 0.25)
        if (tb, rect, col) != live[-1]:          # an older box fades out
            al *= 1 - sm((t - tb - 1.0) / 0.3)
        if al <= 0.01:
            continue
        bx0, by0 = (rect[0] - x0) * k, (rect[1] - y0) * k
        bx1, by1 = (rect[2] - x0) * k, (rect[3] - y0) * k
        d.rounded_rectangle((bx0 - 10, by0 - 10, bx1 + 10, by1 + 10), 14, outline=col + (int(255 * al),), width=6,
                            fill=col + (int(22 * al),))
    label_chip(d, label, sm((t - t0) / 0.3))
    badge(d, t)
    return Image.alpha_composite(frame.convert("RGBA"), over).convert("RGB")


def title_frame(t):
    return rt.still(rt.draw_p, t)


def render_all():
    """Yields (t, frame) in order; a cut crossfades from the last frame of the previous shot."""
    readers, stills = {}, {}
    last, cut_img, cur = None, None, -1
    for f in range(round(DURATION * FPS)):
        t = f / FPS
        if t < TITLE_END:
            img = title_frame(t)
        else:
            i = max(j for j, s in enumerate(SHOTS) if s[0] <= t)
            shot = SHOTS[i]
            if i != cur:
                cur, cut_img = i, last
            if shot[3] is None:
                src_img = stills.setdefault(shot[2], Image.open(HERE / "shots" / shot[2]).convert("RGB"))
            else:
                if i not in readers:
                    readers[i] = Reader(shot[2], shot[3], shot[4], shot[1] - shot[0])
                src_img = readers[i].next() or cut_img
            img = shot_frame(shot, t, src_img)
            if cut_img is not None and t < shot[0] + XF:
                img = Image.blend(cut_img, img, sm((t - shot[0]) / XF))
        last = img
        yield t, img


def main():
    OUT.mkdir(exist_ok=True)
    if "--posters" in sys.argv:
        want = [float(x) for x in sys.argv[sys.argv.index("--posters") + 1:]]
        for t, img in render_all():
            if any(abs(t - w) < 0.5 / FPS for w in want):
                img.save(OUT / f"P_live_{t:.1f}s.png")
        return
    name = OUT / "P_scenario.mp4"
    proc = subprocess.Popen(
        [FF, "-y", "-loglevel", "error", "-f", "rawvideo", "-pix_fmt", "rgb24", "-s", f"{W}x{H}", "-r", str(FPS),
         "-i", "-", "-c:v", "libx264", "-pix_fmt", "yuv420p", "-crf", "17", "-preset", "medium",
         "-movflags", "+faststart", str(name)], stdin=subprocess.PIPE)
    for _, img in render_all():
        proc.stdin.write(img.tobytes())
    proc.stdin.close()
    proc.wait()
    print(f"{name} · {DURATION:.2f} s")


if __name__ == "__main__":
    main()
