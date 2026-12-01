# V7 — Extras (if time allows)

> See [00-overview.md](00-overview.md) for the general rules.

## Audio fingerprinting
- [x] Once a spot is identified by the agents, compute its audio fingerprint (Chromaprint).
- [x] Its later airings are recognised **without transcription or AI**, instantly.
- [x] Measure the savings (calls avoided): 2 h of NRJ, second run: 46 of 49 airings recognised by fingerprint (46 analyst calls avoided, 11 chunks not transcribed at all); shown in "Behind the scenes".

## Free audio cues
- [x] Detect each station's ad-break jingles and use them as ad-break delimiters. *Implemented and unit-tested; on the 2026-11-30 NRJ recordings no jingle recurs around the breaks (best bit error rate between breaks 0.34–0.42, unrelated audio), so none is confirmed on this data.*
- [x] Read stream metadata (title and artist during songs) as a "music" signal. *Unit-tested; not yet run on a live stream.*

## Online deployment
- [ ] Deploy to Cloud Run (services scale to zero without traffic). *Ready, not run (decision: no deployment by Claude Code): production Dockerfiles (all build) and `infra/cloudrun/deploy.sh`.*
- [x] Daily run quota, to cap costs (`DAILY_RUN_QUOTA`, `DAILY_COUNTER_AD_QUOTA`, `DAILY_CHAT_QUOTA`, HTTP 429).
- [x] No live radio online (`DISABLE_LIVE`); recordings served from a cloud bucket (GCS S3 interoperability, configuration only); cached transcripts only (`TRANSCRIPTION_CACHE_ONLY`).

## Decisions taken during V7
- **Fingerprints** (`apps/core-api/src/fingerprint/`): `fpcalc -raw -signed` (Chromaprint 1.5, `-ignore-errors`: it reports "End of file" after a complete fingerprint). A spot (type `spot`, 8–60 s) is fingerprinted once analysed, unless the same spot is already known. Every speech chunk is scanned before transcription: a known spot becomes an ad at once (`source = fingerprint`, analysis copied from its first airing, no analyst call); a chunk fully covered by known spots is not transcribed. Matching: sliding bit error rate < 0.2 over ≥ 8 s. Fingerprints and jingles are kept by a reset, like the brands.
- **Jingles**: 10 s before the first ad of a break (no ad in the 90 s before) and 10 s after the previous break are compared with earlier candidates on a common 4 s stretch; a candidate heard at 2 breaks with different air times (a replay of the same recording does not count) is confirmed and reduced to that stretch. Confirmed jingles found in a chunk (speech or music) become `audio_cues`, inserted in the detector window as "⟦audio cue: …⟧" lines (prompt updated).
- **ICY metadata**: live mode only; read in parallel with ffmpeg (`Icy-MetaData: 1`), mapped to the recorded position (± a few seconds). During an "Artist - Title" song, a chunk needs 8 s of speech (instead of 3) to be transcribed. Titles are stored on chunks and shown in the music zones.
- **Self-healing detection**: while a session runs, a station whose pass was lost (callback missed during a restart) is retried once the pass has timed out — found while testing V7, a lost final pass otherwise left a session `processing` forever.
- **Cloud Run**: production Dockerfiles for core-api (API and worker), agents (`mastra build`; port from `PORT`), web (nginx proxying `/api` with SSE unbuffered), mcp-server; Cloud SQL, Memorystore, a VPC connector and a GCS bucket (HMAC keys) are created by hand; migrations as a Cloud Run job. The script is not executed.
- **Colour theme** (review): a header switch Auto / Light / Dark. Auto follows `prefers-color-scheme`; Light and Dark set `<html data-theme>`, which `index.css` reads. The choice is kept in `localStorage` (`audion.theme`) and applied by an inline script in `index.html` before first paint.
- **Mastra Studio host**: `server.studioHost = localhost` in `apps/agents`. Under Compose the server binds `0.0.0.0` (`MASTRA_HOST`), which Studio reused as its API URL; browsers block `0.0.0.0`, so Studio failed to load. Studio is only served by `mastra dev`, so production is unaffected.
- **Ingest chunk cuts** (review): recordings are cut from the file holding the chunk (a 2-file concat list only across a file boundary), as the live mode already did (`cutSegments`). Seeking into one concat list of a whole day made ffmpeg re-read everything before the position: ~4 s of CPU per 30 s chunk late in a day against ~0.2 s now, which pinned ~5 cores at ×100 with 3 stations.
