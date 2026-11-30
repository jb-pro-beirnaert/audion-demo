# V3 — Understanding ads and the market

> See [00-overview.md](00-overview.md) for the general rules, architecture and data model.

## Goal
Turn detections into competitive intelligence: **who advertises what, where and when.**
This is the minimum presentable demo.

## Features

### Analyst agent (Mastra)
- [ ] Triggered **once** per ad switching to `closed`.
- [ ] Input: the ad transcript (delimited data), station, time, list of known brands.
- [ ] Validated structured output: brand, advertiser, sector, type (`spot` or `host_read`), key message, offer, likely target, call to action, legal mentions present (yes/no). Free-text fields in French, as heard.
- [ ] Matching against `brands`; unknown brand → creation + "new advertiser" alert.
- [ ] Callback `POST /agents/analyses` to NestJS; Langfuse trace id stored with the ad.

### Core API (NestJS)
- [ ] `brands` table and enrichment of `ads`.
- [ ] Aggregates (SQL, no AI):
  - share of voice: number of airings and cumulative duration per brand, within a sector;
  - timeline: airings over time, per station;
  - alerts: new advertiser; brand whose airings double over the period.
- [ ] Filters: station, sector, period.
- [ ] SSE events: `ad.analyzed`, `alert.new_brand`.
- [ ] Signed URL to replay a single ad (chunk excerpt, or chunk playback from the ad's start).

### Front end
- [ ] **Ad card**: brand, sector, type, message, offer, target, duration, station, time, replay button, link to the Langfuse trace.
- [ ] Ad feed enriched with brand and sector.
- [ ] **Dashboard**: share of voice (chart), airing timeline, alert list, filters.

### Evals
- [ ] `npm run eval:analyst`: correct brand and sector on the test set.

## Acceptance criteria
- [ ] Every closed ad has its full card within a few seconds.
- [ ] The same brand aired on several stations is recognised as a single brand.
- [ ] The dashboard updates live during a session.
- [ ] The analyst eval prints the rate of correct brands and sectors.

## Out of scope
Counter-ad, chat, live radio.
