"""Architecture clip of the application video (scene B), and the drawing helpers shared by the
other render scripts. Copied from the Panora video pipeline and adapted to Audion Demo.

The journey of the radio, service by service: the stream reaches Ingest (live, or a recording
replayed at simulated speed), is cut into 30 s slices, the classifier drops music, speech is
stored, announced to Core API, queued in BullMQ and transcribed by the workers; the Mastra agents
detect, analyse, decide and produce the spot; only Core API writes to the database and pushes
everything live to the interface; Langfuse traces every call. Times are clip seconds, PLANNED
from video/script.md until the voiceover is recorded (see timeline.py).

Usage: video/.venv/bin/python video/render_diagram.py [--posters]
"""

import subprocess
import sys
from pathlib import Path

import imageio_ffmpeg
from PIL import Image, ImageDraw, ImageFont

W, H, S, FPS = 1920, 1080, 2, 30
OUT = Path(__file__).parent
POSTERS_DIR = OUT / "out"
FF = imageio_ffmpeg.get_ffmpeg_exe()

SANS = "/System/Library/Fonts/HelveticaNeue.ttc"
MONO = "/System/Library/Fonts/Menlo.ttc"

BG = (248, 250, 252)
INK = (30, 41, 59)
MUTED = (100, 116, 139)
LINE = (148, 163, 184)
CODE = (37, 99, 235)
DATA = (71, 85, 105)
AI = (124, 58, 237)
HUMAN = (22, 163, 74)
EXT = (180, 83, 9)
WRITE = (220, 38, 38)

_fonts = {}


def font(size, bold=False, mono=False):
    key = (size, bold, mono)
    if key not in _fonts:
        _fonts[key] = ImageFont.truetype(MONO if mono else SANS, int(size * S), index=1 if bold else 0)
    return _fonts[key]


def clamp(x):
    return max(0.0, min(1.0, x))


def sm(x):
    x = clamp(x)
    return x * x * (3 - 2 * x)


def appear(t, t0, d=0.45):
    return sm((t - t0) / d)


def mix(c, a, base=BG):
    return tuple(int(base[i] + (c[i] - base[i]) * a) for i in range(3))


def text(d, x, y, s, size, col, a=1.0, bold=False, mono=False, anchor="mm", rise=0):
    if a <= 0.01:
        return
    y += (1 - a) * rise
    d.text((x * S, y * S), s, font=font(size, bold, mono), fill=mix(col, a), anchor=anchor)


def tlen(s, size, bold=False, mono=False):
    return font(size, bold, mono).getlength(s) / S


def rrect(d, box, r, fill=None, outline=None, width=0):
    d.rounded_rectangle([v * S for v in box], r * S, fill=fill, outline=outline, width=int(width * S))


def pill(d, cx, cy, label, size, col, a, filled=False, mono=False, pad=22):
    if a <= 0.01:
        return
    w = tlen(label, size, bold=not mono, mono=mono)
    h = size * 0.9 + 18
    box = (cx - w / 2 - pad, cy - h / 2, cx + w / 2 + pad, cy + h / 2)
    if filled:
        rrect(d, box, h / 2, fill=mix(col, a))
        text(d, cx, cy, label, size, (255, 255, 255), a, bold=not mono, mono=mono)
    else:
        rrect(d, box, h / 2, fill=mix(mix(col, 0.1), a), outline=mix(col, a), width=2)
        text(d, cx, cy, label, size, col, a, bold=not mono, mono=mono)


# ------------------------------------------------------------------ the story

import timeline as tl  # noqa: E402

DURATION = tl.B[1] - tl.B[0]   # recorded voice; see WARP

# Planned voice-over (clip time, French, ~3.3 words per second). Re-sync on the Whisper word times
# once the voiceover is recorded.
#  0.3  « La radio arrive en direct, ou rejouée depuis un enregistrement, dans Ingest, un service en Go. »
#  5.8  « Il la découpe en tranches de trente secondes ; un classifieur Python écarte la musique. »
# 10.8  « La parole est stockée, puis mise en file d'attente : des workers la transcrivent, mot par mot. »
# 16.4  « Les agents Mastra détectent la pub, l'analysent, décident de riposter et produisent le spot. »
# 21.0  « Ils n'écrivent jamais en base : seul le Core API le fait, et pousse tout en direct à l'écran. »
# 27.1  « Le chat, lui, interroge le marché via un serveur MCP en lecture seule. »
# 31.3  « Chaque appel est tracé dans Langfuse. »

NRJ, RTL, SKY = (219, 39, 119), (217, 119, 6), (13, 148, 136)
STATIONS = [("NRJ", NRJ), ("RTL", RTL), ("Skyrock", SKY)]

# Captions, one per step while the voice speaks: (start, name, what it does)
STEPS = [
    (0.3, "Radio · Garage · Ingest (Go)",
     "Trois stations en direct, ou leurs enregistrements rejoués depuis Garage à vitesse simulée."),
    (5.8, "Ingest · Classifier (Python)",
     "Tranches de 30 s ; le classifieur dit musique ou parole : on ne transcrit que la parole."),
    (10.8, "Garage · Core API (API, file BullMQ, workers)",
     "La tranche est rangée dans Garage, l'API la met en file ; chaque worker la récupère et la transcrit."),
    (16.4, "Mastra · agents IA",
     "Détecteur, Analyste, Veille, Riposte : chacun reçoit une tâche et rend un résultat validé."),
    (21.0, "Core API · PostgreSQL · Interface",
     "Les agents ne touchent pas à la base : le Core API écrit, puis pousse tout en direct (SSE)."),
    (27.1, "Chat · serveur MCP",
     "L'agent Chat lit le marché via un serveur MCP en lecture seule, qui passe par le Core API."),
    (31.3, "Langfuse · observabilité", "Chaque appel aux modèles est tracé : prompts, jetons, coût, latence."),
]

NODES = {
    # name: (cx, cy, w, h, title, subtitle, colour, lights up at)
    "radio": (215, 340, 330, 150, "Radio", "flux en direct", EXT, 0.3),
    "classifier": (575, 175, 310, 100, "Classifier", "Python · musique / parole", CODE, 8.0),
    "ingest": (575, 415, 300, 120, "Ingest", "Go · tranches de 30 s", CODE, 3.8),
    "garage": (1080, 175, 300, 100, "Garage", "S3 · enregistrements · tranches", DATA, 2.6),
    "core": (915, 415, 270, 120, "API", "NestJS · seul à écrire", CODE, 11.6),
    "redis": (1240, 415, 300, 120, "Redis · BullMQ", "file d'attente", DATA, 12.6),
    "worker": (1565, 415, 270, 130, "Worker", "exécute les jobs", CODE, 13.9),
    "voxtral": (1565, 175, 240, 100, "Voxtral", "speech-to-text", EXT, 14.8),
    "pg": (1400, 660, 280, 100, "PostgreSQL", "mots · pubs · coûts", DATA, 15.6),
    "mastra": (1000, 730, 400, 230, "Mastra", "agents IA", AI, 16.4),
    "llm": (1740, 780, 240, 90, "LLM · TTS", "OpenAI · Google", EXT, 17.4),
    "web": (215, 860, 300, 100, "Interface", "React · en direct", HUMAN, 24.2),
    "lf": (1400, 880, 260, 80, "Langfuse", "traces · coûts", DATA, 31.3),
    "mcp": (560, 860, 270, 90, "Serveur MCP", "lecture seule · jeton", CODE, 28.3),
}
# The Core API service: one NestJS code base, two entry points (API, worker) around a BullMQ queue
CLUSTER = (760, 298, 1722, 507, "Core API", "NestJS · API + file BullMQ + workers", 11.6)

EDGES = [("radio", "ingest"), ("ingest", "classifier"), ("ingest", "garage"), ("ingest", "core"), ("worker", "garage"),
         ("core", "redis"), ("redis", "worker"), ("worker", "voxtral"), ("worker", "pg"),
         ("core", "mastra"), ("core", "pg"), ("mastra", "llm"), ("core", "web"),
         ("mastra", "lf"), ("mastra", "mcp"), ("mcp", "core")]

# (agent chip, lights up at)
AGENTS = [("Détecteur", 17.2), ("Analyste", 18.0), ("Veille", 18.9), ("Riposte", 19.8), ("Chat", 27.8)]

# The queue: jobs enqueued by the API, taken one by one by the workers (2 from WORKER_X2)
JOB_ARRIVALS = [(12.7, NRJ), (13.0, RTL), (13.3, SKY), (13.6, NRJ), (13.9, RTL), (14.2, SKY), (17.0, NRJ)]
JOB_PULLS = [14.0, 14.8, 15.4, 16.2, 16.8, 17.5, 18.6]
JOB_TIME = 1.3            # how long a worker takes on one job (transcription)
WORKER_X2 = 14.6          # a second worker joins

# (start, from, to, label or None for a plain dot, travel time, colour or None for the sender's)
PACKETS = [
    # Radio -> Ingest: the audio stream of the three stations
    *[(1.0 + 0.55 * i, "radio", "ingest", None, 0.6, STATIONS[i % 3][1]) for i in range(9)],
    (2.0, "radio", "ingest", "flux audio", 1.0, None),
    # ...or a recording replayed from Garage at simulated speed
    (2.9, "garage", "ingest", "enregistrement", 1.0, None),
    *[(4.0 + 0.6 * i, "garage", "ingest", None, 0.7, None) for i in range(3)],
    # Ingest <-> Classifier: music or speech?
    (8.0, "ingest", "classifier", "tranche 30 s", 0.6, None),
    (8.7, "classifier", "ingest", "musique · écartée", 0.6, LINE),
    (9.4, "ingest", "classifier", "tranche 30 s", 0.6, None),
    (10.0, "classifier", "ingest", "parole · gardée", 0.6, HUMAN),
    # Stored in Garage, announced to the API, queued, executed job by job by the workers
    (10.9, "ingest", "garage", "chunk.mp3", 0.8, None),
    (11.7, "ingest", "core", "POST /chunks", 0.8, None),
    *[(t0 - 0.3, "core", "redis", "job", 0.3, c) for t0, c in JOB_ARRIVALS],
    *[(t0 - 0.35, "redis", "worker", None, 0.35, c)
      for t0, (_, c) in zip(JOB_PULLS, JOB_ARRIVALS)],
    # each job: the worker downloads its slice from Garage, sends it to Voxtral, gets the words
    (14.0, "garage", "worker", "chunk.mp3", 0.45, None),
    (14.5, "worker", "voxtral", "audio", 0.4, None),
    (14.92, "voxtral", "worker", "mots", 0.4, EXT),
    *[(t0, "garage", "worker", None, 0.35, None) for t0 in JOB_PULLS[1:]],
    *[(t0 + 0.4, "worker", "voxtral", None, 0.3, None) for t0 in JOB_PULLS[1:]],
    *[(t0 + 0.75, "voxtral", "worker", None, 0.3, EXT) for t0 in JOB_PULLS[1:]],
    (JOB_PULLS[0] + JOB_TIME - 0.1, "worker", "pg", "mots horodatés", 0.8, None),
    *[(t0 + JOB_TIME - 0.1, "worker", "pg", None, 0.5, None) for t0 in JOB_PULLS[1:]],
    # Agents: detection, analysis, watch, riposte (calls out, callbacks back to the API)
    (16.6, "core", "mastra", "fenêtre de texte", 0.7, None),
    (17.4, "mastra", "llm", "prompt", 0.45, None),
    (17.85, "llm", "mastra", None, 0.4, None),
    (18.0, "mastra", "core", "pub détectée", 0.55, None),
    (18.6, "core", "mastra", "analyse", 0.45, None),
    (18.95, "core", "mastra", "veille", 0.45, None),
    (19.45, "mastra", "core", "riposter", 0.5, None),
    (19.8, "core", "mastra", "riposte", 0.45, None),
    (20.2, "mastra", "llm", "script · voix", 0.5, None),
    (20.7, "llm", "mastra", None, 0.4, None),
    # Only Core API writes; it pushes everything live; a human approves
    (21.2, "mastra", "core", "spot prêt", 0.6, None),
    (22.6, "core", "pg", "écrit", 0.6, WRITE),
    (23.0, "core", "pg", None, 0.5, WRITE),
    (24.4, "core", "web", "SSE · en direct", 0.8, None),
    (25.7, "web", "core", "validé", 0.7, HUMAN),
    (26.4, "core", "pg", None, 0.5, WRITE),
    # Chat: the question goes through the API to the Chat agent, which reads through the MCP server
    (27.2, "web", "core", "question", 0.6, HUMAN),
    (27.8, "core", "mastra", "chat", 0.5, None),
    (28.4, "mastra", "mcp", "tool call", 0.5, None),
    (28.95, "mcp", "core", "GET /read", 0.55, None),
    (29.55, "core", "mcp", "données", 0.5, None),
    (30.1, "mcp", "mastra", None, 0.4, None),
    (30.4, "mastra", "core", "réponse", 0.5, None),
    (30.9, "core", "web", "SSE · réponse", 0.6, None),
    # Langfuse: every call is traced
    (31.4, "mastra", "lf", "trace", 0.6, None),
    (32.0, "mastra", "lf", None, 0.5, None),
    (32.5, "mastra", "lf", None, 0.5, None),
]
NO_DB = (21.4, 23.8)      # "pas d'accès à la base" badge on Mastra

# Audio strip above the radio: cut into 30 s slices, then classified
STRIP = (60, 132, 370, 202)          # x0, y0, x1, y1
SLICES = 4
CUT_AT = 5.9                          # the slices appear one by one from here
SLICE_KIND = {1: (9.3, LINE), 2: (10.6, HUMAN)}   # slice index: (classified at, colour)


def on(name, t):
    return appear(t, NODES[name][7], 0.4)


def border(name, toward):
    cx, cy, w, h = NODES[name][:4]
    dx, dy = toward[0] - cx, toward[1] - cy
    sx = (w / 2) / abs(dx) if dx else float("inf")
    sy = (h / 2) / abs(dy) if dy else float("inf")
    s = min(sx, sy)
    return cx + dx * s, cy + dy * s


def ends(a, b):
    return border(a, NODES[b][:2]), border(b, NODES[a][:2])


def glow(d, t, cx, cy, w, h, col, t_on):
    r = sm((t - t_on) / 0.7)
    if 0 < r < 1:
        g = 8 + 34 * r
        rrect(d, (cx - w / 2 - g, cy - h / 2 - g, cx + w / 2 + g, cy + h / 2 + g), 18 + g / 2,
              outline=mix(col, 0.5 * (1 - r)), width=3)


def draw_queue(d, t, cx, cy, dim):
    queued = [c for t_in, c in JOB_ARRIVALS if t >= t_in]
    queued = queued[sum(1 for t_out in JOB_PULLS if t >= t_out - 0.35):]
    x0 = cx - 3 * 40 + 6
    for i in range(6):
        x = x0 + i * 40
        box = (x - 16, cy + 30, x + 16, cy + 50)
        if i < len(queued):
            rrect(d, box, 5, fill=mix(queued[i], dim))
        else:
            rrect(d, box, 5, outline=mix(LINE, 0.5 * dim), width=1.5)


def draw_worker_slots(d, t, cx, cy, dim):
    """One progress bar per worker, filled while it executes a job (colour of the station)."""
    slots = [None, None]
    for i, (t0, (_, c)) in enumerate(zip(JOB_PULLS, JOB_ARRIVALS)):
        if t0 <= t < t0 + JOB_TIME:
            slots[i % 2] = (c, (t - t0) / JOB_TIME)
    for k in range(2):
        a = dim if k == 0 else dim * appear(t, WORKER_X2, 0.4)
        if a <= 0.01:
            continue
        y = cy + 22 + k * 24
        x0, x1 = cx - 100, cx + 100
        rrect(d, (x0, y - 7, x1, y + 7), 7, fill=mix(mix(LINE, 0.15), a), outline=mix(LINE, 0.6 * a), width=1)
        if slots[k]:
            c, u = slots[k]
            rrect(d, (x0, y - 7, x0 + max(14, (x1 - x0) * u), y + 7), 7, fill=mix(c, a))


def draw_cluster(d, t):
    x0, y0, x1, y1, title, sub, t_on = CLUSTER
    k = appear(t, t_on, 0.5)
    if k <= 0.01:
        return
    rrect(d, (x0, y0, x1, y1), 24, fill=mix(mix(CODE, 0.04), k), outline=mix(CODE, 0.55 * k), width=2.5)
    hx = x0 + 110
    text(d, hx, y0 + 24, title, 24, CODE, k, bold=True, anchor="lm")
    text(d, hx + tlen(title, 24, bold=True) + 16, y0 + 24, sub, 19, MUTED, k, anchor="lm")


def draw_node(d, t, name):
    cx, cy, w, h, title, sub, col, t_on = NODES[name]
    k = on(name, t)
    dim = 0.22 + 0.78 * k
    glow(d, t, cx, cy, w, h, col, t_on)
    if name == "worker":
        x2 = appear(t, WORKER_X2, 0.4)
        if x2 > 0.01:
            o = 14 * x2
            rrect(d, (cx - w / 2 + o, cy - h / 2 + o, cx + w / 2 + o, cy + h / 2 + o), 16,
                  fill=mix(mix(col, 0.08), x2), outline=mix(col, 0.7 * x2), width=2)
    rrect(d, (cx - w / 2, cy - h / 2, cx + w / 2, cy + h / 2), 16,
          fill=mix(col, 0.04 + 0.08 * k), outline=mix(col, dim), width=2 + 1.5 * k)
    if name == "mastra":
        text(d, cx, cy - h / 2 + 38, title, 36, col, dim, bold=True)
        text(d, cx, cy - h / 2 + 76, sub, 21, MUTED, dim, mono=True)
        for i, (label, t_a) in enumerate(AGENTS):
            row, col = divmod(i, 3)
            n = min(3, len(AGENTS) - 3 * row)
            ax = cx + (col - (n - 1) / 2) * 126
            ay = cy + 22 + row * 56
            a = appear(t, t_a, 0.35)
            rrect(d, (ax - 60, ay - 21, ax + 60, ay + 21), 21, fill=mix(mix(AI, 0.06 + 0.9 * a), dim),
                  outline=mix(AI, dim * (0.35 + 0.65 * a)), width=2)
            text(d, ax, ay, label, 18, (255, 255, 255) if a > 0.5 else AI, dim * (0.45 + 0.55 * a), bold=True)
    elif name == "radio":
        text(d, cx, cy - 38, title, 30, col, dim, bold=True)
        text(d, cx, cy - 2, sub, 20, MUTED, dim)
        xs = [cx - 98, cx, cx + 98]
        for (label, c), x in zip(STATIONS, xs):
            rrect(d, (x - 44, cy + 22, x + 44, cy + 54), 16, fill=mix(mix(c, 0.12), dim), outline=mix(c, dim), width=2)
            text(d, x, cy + 38, label, 17, c, dim, bold=True)
    elif name == "worker":
        text(d, cx, cy - 40, title, 30, col, dim, bold=True)
        text(d, cx, cy - 8, sub, 20, MUTED, dim)
        draw_worker_slots(d, t, cx, cy, dim)
    elif name == "redis":
        text(d, cx, cy - 34, title, 30, col, dim, bold=True)
        text(d, cx, cy - 2, sub, 20, MUTED, dim)
        draw_queue(d, t, cx, cy, dim)
    else:
        text(d, cx, cy - 15, title, 30, col, dim, bold=True)
        text(d, cx, cy + 21, sub, 20, MUTED, dim)
    if name == "worker":
        x2 = appear(t, WORKER_X2, 0.4)
        if x2 > 0.01:
            pill(d, cx + w / 2 - 6, cy - h / 2 + 2, "×2", 20, col, x2, filled=True, pad=12)


def draw_strip(d, t):
    x0, y0, x1, y1 = STRIP
    a = appear(t, 0.6, 0.5)
    if a <= 0.01:
        return
    text(d, x0, y0 - 20, "flux audio", 20, MUTED, a, bold=True, anchor="lm")
    mid = (y0 + y1) / 2
    n = 46
    # the waveform scrolls while the stream plays
    import math
    for i in range(n):
        x = x0 + (x1 - x0) * (i + 0.5) / n
        amp = (0.35 + 0.65 * abs(math.sin(i * 0.9 + t * 3.1) * math.cos(i * 0.37 - t * 1.3))) * (y1 - y0) / 2 * 0.8
        sl = min(SLICES - 1, int((x - x0) / ((x1 - x0) / SLICES)))
        col = INK
        if sl in SLICE_KIND:
            t_k, c = SLICE_KIND[sl]
            col = tuple(int(INK[j] + (c[j] - INK[j]) * appear(t, t_k, 0.3)) for j in range(3))
        d.line(((x * S, (mid - amp) * S), (x * S, (mid + amp) * S)), fill=mix(col, 0.75 * a), width=int(3 * S))
    # 30 s cuts
    for i in range(1, SLICES):
        c = appear(t, CUT_AT + 0.35 * i, 0.25)
        if c > 0.01:
            x = x0 + (x1 - x0) * i / SLICES
            d.line(((x * S, (y0 - 6) * S), (x * S, (y1 + 6) * S)), fill=mix(CODE, c), width=int(3 * S))
    for i in range(SLICES):
        c = appear(t, CUT_AT + 0.35 * i, 0.25)
        x = x0 + (x1 - x0) * (i + 0.5) / SLICES
        label = "30 s"
        col = MUTED
        if i in SLICE_KIND:
            t_k, kc = SLICE_KIND[i]
            if t >= t_k:
                label, col = ("musique" if kc == LINE else "parole"), (kc if kc != LINE else MUTED)
        text(d, x, y1 + 22, label, 17, col, c, bold=True)


def draw_packet(d, t, t0, a, b, label, dur, colour):
    u = (t - t0) / dur
    if not 0 <= u <= 1:
        return
    p, q = ends(a, b)
    e = sm(u)
    x, y = p[0] + (q[0] - p[0]) * e, p[1] + (q[1] - p[1]) * e
    fade = min(1.0, u * 6, (1 - u) * 6)
    col = colour or NODES[a][6]
    if label is None:
        d.ellipse(((x - 9) * S, (y - 9) * S, (x + 9) * S, (y + 9) * S), fill=mix(col, fade))
    else:
        pill(d, x, y, label, 21, col, fade, filled=True, mono=True, pad=14)


def draw_caption(d, t):
    live = [i for i, (t0, _, _) in enumerate(STEPS) if t >= t0]
    if not live:
        return
    idx = live[-1]
    t0, name, label = STEPS[idx]
    a = appear(t, t0, 0.3)
    if idx + 1 < len(STEPS):
        a *= 1 - sm((t - (STEPS[idx + 1][0] - 0.2)) / 0.2)
    if a <= 0.01:
        return
    y = (1 - a) * 10
    text(d, W / 2, 985 + y, name, 30, INK, a, bold=True)
    text(d, W / 2, 1033 + y, label, 26, MUTED, a)


def draw_no_db(d, t):
    a = appear(t, NO_DB[0], 0.25) * (1 - sm((t - NO_DB[1]) / 0.3))
    if a <= 0.01:
        return
    cx, cy, w, h = NODES["mastra"][:4]
    pill(d, cx, cy - h / 2 - 30, "aucun accès à la base", 22, WRITE, a, pad=20)


def draw(d, t):
    text(d, 80, 60, "Audion Demo · architecture", 34, INK, appear(t, 0.0), bold=True, anchor="lm")
    text(d, W - 80, 60, "microservices · file d'attente · agents IA", 26, MUTED, appear(t, 0.2), anchor="rm")

    draw_strip(d, t)
    draw_cluster(d, t)

    for a, b in EDGES:
        k = min(on(a, t), on(b, t))
        p, q = ends(a, b)
        d.line(((p[0] * S, p[1] * S), (q[0] * S, q[1] * S)), fill=mix(LINE, 0.3 + 0.7 * k),
               width=int((2 + 2 * k) * S))

    for name in NODES:
        draw_node(d, t, name)

    draw_no_db(d, t)

    for packet in PACKETS:
        draw_packet(d, t, *packet)

    draw_caption(d, t)


# The animation was timed on the planned voice; WARP maps clip time on the recorded voice (Whisper
# word times, clip time = raw voice - 22.85) to that planned time, phrase by phrase.
WARP = [  # (recorded clip time, planned clip time)
    (0.0, 0.0), (0.15, 0.3),        # « La radio arrive en direct… »
    (3.09, 3.8),                    # « …dans Ingest »
    (4.39, 5.8),                    # « Il la découpe en tranches de trente secondes »
    (6.65, 8.0),                    # « un classifieur Python écarte la musique »
    (8.73, 10.8),                   # « La parole est stockée »
    (10.07, 12.6),                  # « mise en file d'attente »
    (10.95, 13.9),                  # « des workers la transcrivent »
    (13.01, 16.4),                  # « Les agents Mastra détectent la pub… »
    (17.57, 21.0),                  # « Ils n'écrivent jamais en base »
    (19.25, 22.4),                  # « seul le Core API le fait »
    (22.03, 27.1),                  # « Le chat, lui, interroge le marché… »
    (25.67, 31.3),                  # « Chaque appel est tracé dans Langfuse. »
    (tl.B[1] - tl.B[0], 34.0),
]


def warp(t):
    for (a0, p0), (a1, p1) in zip(WARP, WARP[1:]):
        if t <= a1:
            return p0 + (p1 - p0) * (t - a0) / (a1 - a0)
    return WARP[-1][1]


def frame(t):
    img = Image.new("RGB", (W * S, H * S), BG)
    draw(ImageDraw.Draw(img), warp(t))
    return img.resize((W, H), Image.LANCZOS)


def encode(name, duration):
    n = round(duration * FPS)
    proc = subprocess.Popen(
        [FF, "-y", "-loglevel", "error", "-f", "rawvideo", "-pix_fmt", "rgb24", "-s", f"{W}x{H}",
         "-r", str(FPS), "-i", "-", "-c:v", "libx264", "-pix_fmt", "yuv420p", "-crf", "16",
         "-preset", "medium", "-movflags", "+faststart", str(OUT / name)],
        stdin=subprocess.PIPE,
    )
    for i in range(n):
        proc.stdin.write(frame(i / FPS).tobytes())
    proc.stdin.close()
    proc.wait()
    print(f"{OUT / name} · {duration:.2f} s")


POSTERS = (20.5, 29.0, 30.95, 33.0)

if __name__ == "__main__":
    if "--posters" in sys.argv:
        POSTERS_DIR.mkdir(exist_ok=True)
        for p in POSTERS:
            frame(p).save(POSTERS_DIR / f"B_architecture_{p:.1f}s.png")
    else:
        encode("B_architecture.mp4", DURATION)
