"""Title clips of the application video: intro (A), the scenario (P), closing + CV (H), and the
preview image (the first frame of the video, also attached as its cover).

Times are video seconds relative to each clip; the voice cues in comments are raw voiceover times
(see timeline.py).

Usage: <venv>/bin/python video/render_titles.py [A|P|H|thumb ...] [--posters]
"""

import subprocess
import sys
from pathlib import Path

from PIL import Image, ImageDraw

import timeline as tl
from render_diagram import (AI, BG, CODE, EXT, FF, FPS, HUMAN, INK, MUTED, S, H, W, appear, mix, rrect, sm,
                            text, tlen)

OUT = Path(__file__).parent
CV_PNG = OUT / "cv_page1.png"
CLIP_DIR = OUT / "out"     # rendered clips (git-ignored)
EDGE = (214, 221, 230)
LINKEDIN = "linkedin.com/in/jean-bryce-beirnaert"
GITHUB = "github.com/jb-pro-beirnaert/audion-demo"


def encode(name, duration, draw):
    n = round(duration * FPS)
    proc = subprocess.Popen(
        [FF, "-y", "-loglevel", "error", "-f", "rawvideo", "-pix_fmt", "rgb24", "-s", f"{W}x{H}",
         "-r", str(FPS), "-i", "-", "-c:v", "libx264", "-pix_fmt", "yuv420p", "-crf", "16",
         "-preset", "medium", "-movflags", "+faststart", str(CLIP_DIR / name)],
        stdin=subprocess.PIPE,
    )
    for i in range(n):
        proc.stdin.write(still(draw, i / FPS).tobytes())
    proc.stdin.close()
    proc.wait()
    print(f"{CLIP_DIR / name} · {duration:.2f} s")


def still(draw, t):
    img = Image.new("RGB", (W * S, H * S), BG)
    draw(ImageDraw.Draw(img), t)
    return img.resize((W, H), Image.LANCZOS)


def chips(d, t, labels, y, size, col, times, k=1.0):
    widths = [tlen(c, size, bold=True) + 64 for c in labels]
    gap = 28
    x = W / 2 - (sum(widths) + gap * (len(labels) - 1)) / 2
    for c, w, t0 in zip(labels, widths, times):
        ca = (appear(t, t0, 0.3) if t0 is not None else 1.0) * k
        if ca > 0.01:
            yy = y + (1 - ca) * 20
            h = size + 32
            rrect(d, (x, yy - h / 2, x + w, yy + h / 2), h / 2, fill=mix(mix(col, 0.12), ca),
                  outline=mix(col, ca), width=3)
            text(d, x + w / 2, yy, c, size, col, ca, bold=True)
        x += w + gap


# ---------------------------------------------------------------- A · intro (preview card first)

A_LEN = tl.A[1] - tl.A[0]


def title_card(d, k=1.0):
    """The preview: fully drawn at t = 0 so the video never opens on a blank frame."""
    text(d, 80, 80, "Audion Demo · candidature", 28, MUTED, k, bold=True, anchor="lm")
    text(d, W / 2, 300, "Candidature · Senior Software Engineer", 38, MUTED, k, bold=True)
    text(d, W / 2, 410, "Jean-Bryce Beirnaert", 110, INK, k, bold=True)
    text(d, W / 2, 545, "Démo : des agents IA pour la publicité audio", 50, AI, k, bold=True)
    chips(d, 0, ["Mastra", "MCP", "Langfuse", "BullMQ", "NestJS · React · Go"], 690, 34, CODE, [None] * 5, k)
    text(d, W / 2, 820, "inspirée du secteur d'Audion · marques de riposte fictives", 30, MUTED, k)


def draw_a(d, t):
    # Raw voice (= video time, no silence before 10.5 s): "Bonjour, je suis Jean-Bryce Beirnaert, et je
    # candidate au poste de Senior Software Engineer chez Audion." 0.0 -> 4.4 ; "Pour vous montrer mes
    # compétences," 4.86 ; "notamment l'intégration d'agents IA" 6.14 -> 7.4 ; "dans un projet," 7.54 ;
    # "j'ai construit un projet autour de votre secteur." 8.54 -> 10.3
    k1 = 1 - sm((t - 4.45) / 0.35)
    if k1 > 0:
        title_card(d, k1)
    if t > 4.5:
        text(d, W / 2, 330, "Mes compétences", 64, INK, appear(t, 4.86), bold=True, rise=24)
        text(d, W / 2, 430, "intégrer des agents IA dans un projet", 64, AI, appear(t, 6.3), bold=True, rise=24)
        text(d, W / 2, 610, "un projet construit autour de votre secteur", 60, EXT, appear(t, 8.7), bold=True,
             rise=28)


# ---------------------------------------------------------------- P · the demo (a cover letter)

P_LEN = tl.P[1] - tl.P[0]


def card(d, cx, cy, w, h, title, lines, col, a, line_times, t):
    if a <= 0.01:
        return
    y = cy + (1 - a) * 24
    rrect(d, (cx - w / 2, y - h / 2, cx + w / 2, y + h / 2), 22, fill=mix(mix(col, 0.07), a),
          outline=mix(col, a), width=3)
    text(d, cx, y - h / 2 + 62, title, 44, col, a, bold=True)
    for i, (ln, t0) in enumerate(zip(lines, line_times)):
        la = appear(t, t0, 0.3) * a
        text(d, cx, y - h / 2 + 150 + i * 62, ln, 31, INK, la, rise=10)


def arrow(d, x0, x1, y, a):
    if a <= 0.01:
        return
    xe = x0 + (x1 - x0) * a
    d.line(((x0 * S, y * S), (xe * S, y * S)), fill=mix(MUTED, a), width=5 * S)
    if a > 0.9:
        d.polygon([((xe + 6) * S, y * S), ((xe - 16) * S, (y - 13) * S), ((xe - 16) * S, (y + 13) * S)],
                  fill=mix(MUTED, a))


def draw_p(d, t):
    # Clip time = raw voice - 10.5 (0.5 s of silence inserted at 10.5). Raw voice: "Ce n'est pas un
    # produit," 10.68 ; "c'est une démo." 11.68 ; "Voyez-la comme une lettre de motivation." 12.5 -> 13.9 ;
    # "Pour avoir de vraies données, j'ai pris l'exemple de la radio." 14.32 -> 16.5 ; "Des agents IA"
    # 16.9 ; "y repèrent les pubs," 17.6 ; "les analysent" 18.64 ; "et préparent des spots de publicité"
    # 19.28 ; "pour le client," 20.6 ; "basés sur les données de ses concurrents." 21.36 -> 22.7
    def r(raw):
        return raw - 10.5

    k1 = 1 - sm((t - r(14.2)) / 0.35)
    if k1 > 0:
        s2a, s2b = "Pas un produit.", "Une démo."
        w2a, w2b = tlen(s2a, 76), tlen(s2b, 76, bold=True)
        x0 = W / 2 - (w2a + 34 + w2b) / 2
        text(d, x0, 470, s2a, 76, INK, appear(t, r(10.68), 0.35) * k1, anchor="lm", rise=20)
        text(d, x0 + w2a + 34, 470, s2b, 76, AI, appear(t, r(11.68), 0.35) * k1, bold=True, anchor="lm", rise=20)
        text(d, W / 2, 620, "à voir comme une lettre de motivation", 52, HUMAN, appear(t, r(12.5), 0.4) * k1,
             bold=True, rise=18)
    if t < r(14.1):
        return
    text(d, 80, 80, "La démo", 34, INK, appear(t, r(14.32)), bold=True, anchor="lm")
    text(d, W - 80, 80, "des données réelles · des agents IA · un spot pour le client", 26, MUTED,
         appear(t, r(14.5)), anchor="rm")
    card(d, 360, 540, 470, 420, "La radio", ["source de données", "NRJ · RTL · Skyrock", "en direct ou rejouée"],
         EXT, appear(t, r(15.66)), [r(15.9), r(16.2), r(16.45)], t)
    arrow(d, 610, 700, 540, appear(t, r(16.7), 0.4))
    card(d, 960, 540, 470, 420, "Agents IA", ["repèrent les pubs", "les analysent", "préparent des spots"],
         AI, appear(t, r(16.9)), [r(17.76), r(18.64), r(19.4)], t)
    arrow(d, 1210, 1300, 540, appear(t, r(20.3), 0.4))
    card(d, 1560, 540, 470, 420, "Pour le client", ["Panier Volta", "un spot de riposte", "basé sur ses concurrents"],
         HUMAN, appear(t, r(20.6)), [r(20.86), r(21.36), r(21.9)], t)


# ------------------------------------------------------------- H · closing + CV

# Closing voice (French), clip time = raw voice - 80.2 (Whisper word times):
# « Le code orchestre, l'IA analyse et l'humain décide. Ce que vous cherchez, j'aime le construire.
#   Je serais ravi d'en discuter avec vous et de poursuivre le processus de recrutement. Merci ! »
V = {
    "code": 0.18, "ia": 1.36, "humain": 2.36,
    "cherchez": 3.42, "construire": 4.32,
    "ravi": 5.08, "poursuivre": 6.84,
    "merci": 8.7, "end": 9.25,
}

H_CARD = V["end"] + 1.2   # a short hold on "Merci !", then the CV
XFADE = 0.5
CV_LEN = 7.0
H_LEN = H_CARD + XFADE + CV_LEN


def draw_h(d, t):
    # The three columns appear on the voice and stay until the CV
    cols = [("Le code orchestre", CODE, V["code"]), ("L'IA analyse", AI, V["ia"]),
            ("L'humain décide", HUMAN, V["humain"])]
    for (s_, col, t0), x in zip(cols, (400, 960, 1520)):
        a = appear(t, t0, 0.4)
        if a > 0.01:
            r = 13
            y = 165 + (1 - a) * 20
            d.ellipse(((x - r) * S, (y - r) * S, (x + r) * S, (y + r) * S), fill=mix(col, a))
        text(d, x, 245, s_, 54, col, a, bold=True, rise=20)

    # The sentences, on the voice, then they give way to the contact card
    k1 = 1 - sm((t - (V["end"] + 0.1)) / 0.4)
    if k1 > 0:
        text(d, W / 2, 440, "Ce que vous cherchez,", 62, INK, appear(t, V["cherchez"]) * k1, bold=True, rise=22)
        text(d, W / 2, 530, "j'aime le construire.", 62, AI, appear(t, V["construire"]) * k1, bold=True, rise=22)
        text(d, W / 2, 675, "Je serais ravi d'en discuter avec vous", 50, INK, appear(t, V["ravi"]) * k1, rise=20)
        text(d, W / 2, 750, "et de poursuivre le processus de recrutement.", 50, INK,
             appear(t, V["poursuivre"]) * k1, rise=20)
        text(d, W / 2, 880, "Merci !", 76, HUMAN, appear(t, V["merci"], 0.3) * k1, bold=True, rise=18)



_cv = {}


def cv_image():
    if "img" not in _cv:
        im = Image.open(CV_PNG).convert("RGB")
        hh = 1000 * S
        _cv["img"] = im.resize((round(im.width * hh / im.height), hh), Image.LANCZOS)
    return _cv["img"]


def draw_cv(d):
    img = d._image
    cv = cv_image()
    cw, ch = cv.size
    x0, y0 = int(1275 * S - cw / 2), int(40 * S)
    rrect(d, (x0 / S - 10, y0 / S - 10, (x0 + cw) / S + 10, (y0 + ch) / S + 10), 14, fill=(226, 232, 240))
    img.paste(cv, (x0, y0))
    # Contact block, centred in the space left of the CV
    cx = (x0 / S - 10) / 2
    text(d, cx, 335, "Curriculum vitae", 30, AI, 1, bold=True)
    text(d, cx, 415, "Jean-Bryce", 64, INK, 1, bold=True)
    text(d, cx, 495, "Beirnaert", 64, INK, 1, bold=True)
    text(d, cx, 575, "Senior Software Engineer", 32, MUTED, 1)
    d.line((((cx - 150) * S, 635 * S), ((cx + 150) * S, 635 * S)), fill=EDGE, width=2 * S)
    text(d, cx, 695, "linkedin.com/in/jean-bryce-beirnaert", 26, CODE, 1, bold=True)
    text(d, cx, 750, "github.com/jb-pro-beirnaert/audion-demo", 22, MUTED, 1, mono=True)

def draw_hcv(d, t):
    if t < H_CARD:
        draw_h(d, t)
        return
    if t >= H_CARD + XFADE:
        draw_cv(d)
        return
    a = sm((t - H_CARD) / XFADE)
    one = Image.new("RGB", d._image.size, BG)
    two = Image.new("RGB", d._image.size, BG)
    draw_h(ImageDraw.Draw(one), t)
    draw_cv(ImageDraw.Draw(two))
    d._image.paste(Image.blend(one, two, a))


CLIPS = {
    "A": ("A_intro.mp4", A_LEN, draw_a, (0.0, 5.5, 7.0, 10.0)),
    "P": ("P_scenario.mp4", P_LEN, draw_p, (2.5, 6.0, 9.0, 12.5)),
    "H": ("H_fin.mp4", H_LEN, draw_hcv, (9.0, 10.8, 14.0)),
}

if __name__ == "__main__":
    args = [a for a in sys.argv[1:] if not a.startswith("--")]
    for key in args or [*CLIPS, "thumb"]:
        if key == "thumb":
            still(lambda d, t: title_card(d), 0).save(CLIP_DIR / "thumbnail.png")
            print(CLIP_DIR / "thumbnail.png")
            continue
        name, duration, draw, posters = CLIPS[key]
        if "--posters" in sys.argv:
            for p in posters:
                still(draw, p).save(CLIP_DIR / f"{Path(name).stem}_{p:.1f}s.png")
        else:
            encode(name, duration, draw)
