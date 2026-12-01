"""Assemble the application video: intro + the demo + architecture + demo + closing/CV, with the
voiceover (silences inserted at timeline.CUTS), the riposte spot mixed into its silence, and
out/thumbnail.png attached as the cover image. Copied from the Panora pipeline, adapted.

Usage: video/.venv/bin/python video/assemble.py
"""

import subprocess
from pathlib import Path

import timeline as tl
from demo_shots import SPOT
from render_diagram import FF

HERE = Path(__file__).parent
OUT = HERE / "out"
CLIPS = ["A_intro.mp4", "P_scenario.mp4", "B_architecture.mp4", "D_demo.mp4", "H_fin.mp4"]
FINAL = "audion-candidature.mp4"


def run(*args):
    subprocess.run([FF, "-y", "-loglevel", "error", *args], check=True, cwd=OUT)


def voice_with_pauses():
    parts, labels, prev = [], [], 0.0
    for i, (c, gap) in enumerate(tl.CUTS):
        parts.append(f"[0:a]atrim={prev}:{c},asetpts=PTS-STARTPTS[v{i}];"
                     f"aevalsrc=0:d={gap}:s=44100,aformat=channel_layouts=mono[s{i}];")
        labels += [f"[v{i}]", f"[s{i}]"]
        prev = c
    parts.append(f"[0:a]atrim={prev},asetpts=PTS-STARTPTS[vend];")
    labels.append("[vend]")
    graph = "".join(parts) + "".join(labels) + f"concat=n={len(labels)}:v=0:a=1[voice];"
    # the riposte spot, faded in and out, in the silence made for it
    ms = round(tl.SPOT_AT * 1000)
    graph += (f"[1:a]atrim=0:{tl.SPOT_LEN},asetpts=PTS-STARTPTS,aformat=channel_layouts=mono,"
              f"afade=t=in:d=0.15,afade=t=out:st={tl.SPOT_LEN - 0.4}:d=0.4,volume=0.5,adelay={ms}[spot];"
              "[voice][spot]amix=inputs=2:duration=first:normalize=0[a]")
    run("-i", str(HERE / "voiceover.mp3"), "-i", str(HERE / "shots" / SPOT[0]), "-filter_complex", graph,
        "-map", "[a]", "-c:a", "pcm_s16le", "voice_paused.wav")


def main():
    voice_with_pauses()
    (OUT / "concat.txt").write_text("".join(f"file '{c}'\n" for c in CLIPS))
    run("-f", "concat", "-safe", "0", "-i", "concat.txt", "-c", "copy", "video_only.mp4")
    probe = subprocess.run([FF, "-i", str(OUT / "video_only.mp4")], capture_output=True, text=True).stderr
    h, m, sec = probe.split("Duration: ")[1].split(",")[0].split(":")
    total = int(h) * 3600 + int(m) * 60 + float(sec)
    run("-i", "video_only.mp4", "-i", "voice_paused.wav", "-filter_complex", "[1:a]apad[a]",
        "-map", "0:v", "-map", "[a]", "-t", f"{total:.3f}", "-c:v", "copy", "-c:a", "aac", "-b:a", "192k",
        "with_audio.mp4")
    run("-i", "with_audio.mp4", "-i", "thumbnail.png", "-map", "0", "-map", "1", "-c", "copy",
        "-c:v:1", "png", "-disposition:v:1", "attached_pic", "-movflags", "+faststart", FINAL)
    for f in ("concat.txt", "video_only.mp4", "voice_paused.wav", "with_audio.mp4"):
        (OUT / f).unlink()
    probe = subprocess.run([FF, "-i", str(OUT / FINAL)], capture_output=True, text=True).stderr
    print("\n".join(line for line in probe.splitlines() if "Duration" in line or "Stream" in line))


if __name__ == "__main__":
    main()
