# V3 — Understanding ads and the market

> See [00-overview.md](00-overview.md) for the general rules, architecture and data model.

## Goal
Turn detections into competitive intelligence: **who advertises what, where and when.**
This is the minimum presentable demo.

## Features

### Analyst agent (Mastra)
- [x] Triggered **once** per ad switching to `closed`.
- [x] Input: the ad transcript (delimited data), station, time, list of known brands.
- [x] Validated structured output: brand, advertiser, sector, type (`spot` or `host_read`), key message, offer, likely target, call to action, legal mentions present (yes/no). Free-text fields in French, as heard.
- [x] Matching against `brands`; unknown brand → creation + "new advertiser" alert.
- [x] Callback `POST /agents/analyses` to NestJS; Langfuse trace id stored with the ad.

### Core API (NestJS)
- [x] `brands` table and enrichment of `ads`.
- [x] Aggregates (SQL, no AI):
  - share of voice: number of airings and cumulative duration per brand, within a sector;
  - timeline: airings over time, per station;
  - alerts: new advertiser; brand whose airings double over the period.
- [x] Filters: station, sector, period.
- [x] SSE events: `ad.analyzed`, `alert.new_brand`.
- [x] Signed URL to replay a single ad (chunk excerpt, or chunk playback from the ad's start).

### Front end
- [x] **Ad card**: brand, sector, type, message, offer, target, duration, station, time, replay button, link to the Langfuse trace.
- [x] Ad feed enriched with brand and sector.
- [x] **Dashboard**: share of voice (chart), airing timeline, alert list, filters.

### Evals
- [x] `npm run eval:analyst`: correct brand and sector on the test set.

## Acceptance criteria
- [x] Every closed ad has its full card within a few seconds (23/23 ads analysed during an x100 run of NRJ + Skyrock).
- [x] The same brand aired on several stations is recognised as a single brand (Bouygues Telecom, Cdiscount, E.Leclerc on NRJ and Skyrock → one brand each).
- [x] The dashboard updates live during a session (refreshes, debounced, on every ad event).
- [x] The analyst eval prints the rate of correct brands and sectors: brand 93 %, sector 96 %, type 96 % on 28 ads (`gpt-6-luna`).

## Decisions taken during V3
- **Model**: `ANALYST_MODEL` (default `openai/gpt-6-luna`, falls back to `DETECTOR_MODEL`), same OpenAI-compatible endpoint.
- **Sectors**: fixed English keys aligned with the test set (`retail`, `fast_food`, `food_beverage`, `telecom`, `energy`, `automotive`, `beauty_fashion`, `home_furnishing`, `entertainment_media`, `gambling`, `finance_insurance`, `travel`, `public_service`, `other`); labels translated in the front end.
- **Analyst input**: the ad's transcript lines (delimited), station, air time, duration and up to 300 known (non-fictional) brands. It returns `knownBrand` when it recognises one; NestJS only trusts a name that really is in the list.
- **Brand matching** (`brand-match.ts`, unit-tested): normalised key (lowercase, no accents or punctuation), then containment for keys of 5+ characters ("Téléthon" ≈ "AFM-Téléthon"). The `brands` table is shared by all sessions and kept by a reset.
- **Once per ad**: claimed with an atomic update on `analysisStatus`; `POST /ads/:id/analyze` re-runs it by hand. The analysis trace id is stored apart from the detector's (`analysisTraceId`).
- **Air time**: `ads.airedAt` = station `airedAtBase` + start. File names carry the recording machine's local time: `RECORDINGS_TZ` (default `Europe/Paris`; the V0 recordings were made in `Indian/Reunion`). The UI shows air times in Paris time.
- **Aggregates** (`GET /dashboard`): scope = the session by default, or all sessions (replays of the same recordings then count twice). New advertiser = first detection of the brand inside the period; doubling = second half of the period ≥ 2× the first (and ≥ 2 airings).
- **Charts**: hand-written SVG/CSS (no chart library), validated categorical palette, colour = sector (8 fixed slots, other sectors grey), legend + hover text; share of voice is shown per sector (bars of each brand's share of the sector's ad time).
- **Replay**: `GET /ads/:id/replay` returns the signed URLs of the chunks covering the ad; the player plays from its start to its end.
- **Langfuse links**: `${LANGFUSE_BASE_URL}/project/${LANGFUSE_PROJECT_ID}/traces/<id>` when `LANGFUSE_PROJECT_ID` is set, else `/trace/<id>`.

## Out of scope
Counter-ad, chat, live radio.
