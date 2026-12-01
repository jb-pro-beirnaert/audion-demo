"""Shared timeline of the application video (copied from the Panora video pipeline, adapted).

Word times come from a local Whisper transcription of video/voiceover.mp3 (the raw ElevenLabs file,
word times in video/voiceover_words.json). To give the viewer time to read, silences are inserted
into the voiceover at the pauses between parts (CUTS: (time in the raw voiceover, silence added)),
plus 3 s for the riposte spot heard in the demo. Scripts write times in raw-voiceover seconds and
convert them with `new()` (a moment of speech) or `cut()` (where a shot starts).
"""

VOICE_END = 89.45

SPOT_CUT = 74.5            # "…plan média | et je valide": the spot plays in this silence
SPOT_LEN = 3.0

CUTS = [
    (10.5, 0.5),           # after the intro
    (22.85, 0.6),          # after "the demo"
    (50.3, 0.6),           # after the architecture
    (SPOT_CUT, SPOT_LEN),  # the riposte spot
    (80.2, 0.6),           # after the demo
]


def new(t):
    """Raw voiceover time -> video time (after the inserted silences)."""
    return t + sum(g for c, g in CUTS if c < t)


def cut(c):
    """Video time at which the silence inserted at raw time `c` starts (= the next shot starts)."""
    return c + sum(g for c0, g in CUTS if c0 < c)


def after(c):
    """Video time at which the voice resumes after the silence inserted at `c`."""
    return cut(c) + dict(CUTS)[c]


# Video sections (video time): each part keeps the silence that follows it
A = (0.0, after(10.5))              # intro
P = (A[1], after(22.85))            # the demo: not a product, a cover letter
B = (P[1], after(50.3))             # architecture: the journey of the radio, service by service
D = (B[1], after(80.2))             # demo
H_START = D[1]                      # closing + CV
SPOT_AT = cut(SPOT_CUT)             # video time of the riposte spot
