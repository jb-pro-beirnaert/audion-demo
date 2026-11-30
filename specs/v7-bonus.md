# V7 — Extras (if time allows)

> See [00-overview.md](00-overview.md) for the general rules.

## Audio fingerprinting
- [ ] Once a spot is identified by the agents, compute its audio fingerprint (Chromaprint).
- [ ] Its later airings are recognised **without transcription or AI**, instantly.
- [ ] Measure the savings (calls avoided).

## Free audio cues
- [ ] Detect each station's ad-break jingles and use them as ad-break delimiters.
- [ ] Read stream metadata (title and artist during songs) as a "music" signal.

## Online deployment
- [ ] Deploy to Cloud Run (services scale to zero without traffic).
- [ ] Daily run quota, to cap costs.
- [ ] No live radio online; recordings served from a cloud bucket (same S3 code as Garage, configuration only), cached transcripts only.
