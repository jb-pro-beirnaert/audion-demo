# V0 — Feasibility check

> See [00-overview.md](00-overview.md) for the general rules.

## Goal
Confirm that ad detection is realistic before writing any architecture.

## Version-specific rules
- **Throwaway** scripts, in `poc/`. This code will not be reused.
- Only two things are kept: the annotated test set (`evals/dataset/`) and the findings (`poc/RESULTS.md`).
- No service, no Docker, no architecture — **one exception** (decided by Jean-Bryce): `apps/audio-classifier` is created in V0 and runs inaSpeechSegmenter in Docker Compose, to get a TensorFlow-compatible Python. In V0 it is only a batch command (`docker compose run --rm audio-classifier …`); the `POST /classify` HTTP API stays in V2.
- Scripts read the recordings from disk through `RADIO_DIR` and API keys from `.env` (never hard-coded, never read by Claude Code). Any new variable goes into `.env.example` and is announced to Jean-Bryce.

## Tasks

### 1. Recordings
- [ ] Record 2 to 3 morning shows of the 4 stations with `scripts/record-radios.sh`.
- [ ] Check that each stream actually carries ads (and whether RMC `no_ssai` airs the FM ads).

### 2. Music / speech filter
- [ ] Run inaSpeechSegmenter on 30 min of NRJ and 30 min of Skyrock.
- [ ] Check by ear: are ads with background music, and the host talking over a song intro, classified as speech?
- [ ] Measure the share of audio classified as music only (potential savings).
- [ ] Propose the speech threshold per 30 s chunk (3 s proposed).

### 3. Transcription
- [ ] Transcribe the same 30 min with Voxtral and with Groq.
- [ ] Compare: brand names, word-level timestamps, hallucinated text over music, cost, duration.
- [ ] Test the brand list passed to Voxtral.

### 4. Test set annotation
- [ ] Pick 1 h of representative audio (mix of the 4 stations, at least one full ad break per station).
- [ ] Annotate: start, end, brand, sector, type (spot or host-read) of each ad; music zones.
- [ ] Format: one JSON file per excerpt in `evals/dataset/` (see below).

```json
{
  "audioFile": "nrj/nrj_07-10-00.mp3",
  "station": "nrj",
  "durationMs": 600000,
  "ads": [
    { "startMs": 20000, "endMs": 50000, "brand": "Burger King", "sector": "fast_food", "type": "spot" }
  ],
  "musicZones": [
    { "startMs": 120000, "endMs": 300000 }
  ]
}
```

### 5. First detection prompt
- [ ] Write a detection prompt (English instructions, French examples) applied to transcripts in 3 min windows.
- [ ] Compute precision and recall against the annotation (2 s tolerance).
- [ ] Try a small fast model and a stronger one; record the cost.

## Deliverables
- `evals/dataset/*.json`: the annotated test set (kept).
- `poc/RESULTS.md`: chosen speech threshold, confirmed transcription provider, candidate LLM, precision and recall obtained, measured costs, pitfalls.

## Done when
- [ ] The 1 h test set is annotated.
- [ ] A first precision and recall figure exists.
- [ ] The "speech threshold" and "language model" open questions have a reasoned proposal.
